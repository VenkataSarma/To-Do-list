"""
TaskFlow advisor training - v3.

Trains ONE model from the user's own household history
(`ml/data/household.xlsx`) and exports `server/src/intelligence/advisor-model.json`.

The dataset has priority labels, unlike the earlier files. That lets the model
learn how long a task of each priority actually takes, and how often it is late.

What is produced
----------------
* per-task x priority empirical completion distributions (101 quantiles)
* global priority distributions
* daily-burden buckets (how many tasks were open when a task was added)
* a logistic late-risk model with task, priority, lead, burden and weekend
  features
* transparent capacity rules (sleep quality multiplier + working hours)

The sleep/work-hour part is NOT learned from the dataset: the file has no such
columns. It is a documented heuristic used at inference time from the user's
daily check-in.
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, brier_score_loss, roc_auc_score

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DATASET = ROOT / "ml" / "data" / "household.xlsx"
DEFAULT_OUT = ROOT / "server" / "src" / "intelligence" / "advisor-model.json"

QS = [round(i / 100, 2) for i in range(101)]
PRIORITIES = ["Low", "Medium", "High", "Critical"]
LEAD_BUCKETS = [
    ("0", 0, 0), ("1", 1, 1), ("2", 2, 2), ("3", 3, 3),
    ("4-6", 4, 6), ("7-10", 7, 10), ("11+", 11, 10_000),
]
BURDEN_BUCKETS = [
    ("0-2", 0, 2), ("3-5", 3, 5), ("6-10", 6, 10), ("11+", 11, 10_000),
]
SLEEP_FACTORS = {"poor": 0.65, "okay": 0.85, "good": 1.0, "great": 1.1}


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser()
    p.add_argument("--dataset", type=Path, default=DEFAULT_DATASET)
    p.add_argument("--out", type=Path, default=DEFAULT_OUT)
    return p.parse_args()


def bucket_label(value: float, buckets: list[tuple[str, int, int]]) -> str:
    for label, lo, hi in buckets:
        if lo <= value <= hi:
            return label
    return buckets[-1][0]


def qgrid(values: pd.Series) -> list[float]:
    clean = values.dropna()
    if clean.empty:
        return [0.0] * len(QS)
    return [round(float(clean.quantile(q)), 3) for q in QS]


def qsummary(values: pd.Series) -> dict[str, float]:
    clean = values.dropna()
    out = {}
    for name, q in [("p25", .25), ("p50", .5), ("p60", .6), ("p80", .8), ("p90", .9)]:
        out[name] = round(float(clean.quantile(q)), 2) if len(clean) else 0.0
    return out


def stats_block(frame: pd.DataFrame) -> dict:
    done = frame.dropna(subset=["delay"])
    late = done["delay"] > 0
    late_only = done.loc[late, "delay"]
    return {
        "n": int(len(done)),
        "lateRate": round(float(late.mean()), 4) if len(done) else 0.0,
        "lead": qsummary(done["lead"]),
        "duration": qsummary(done["duration"]),
        "delay": qsummary(done["delay"]),
        "durationQuantiles": qgrid(done["duration"]),
        "typicalExtensionDays": round(float(late_only.median()), 2) if len(late_only) else 0.0,
    }


def load_frame(path: Path) -> tuple[pd.DataFrame, int, int]:
    df = pd.read_excel(path)
    total = int(len(df))
    needed = {"task_id", "task", "added_date", "deadline_date", "completed_date", "priority"}
    missing = needed - set(df.columns)
    if missing:
        raise SystemExit(f"Dataset is missing columns: {sorted(missing)}")

    for c in ["added_date", "deadline_date", "completed_date"]:
        df[c] = pd.to_datetime(df[c], errors="coerce")

    missing_completed = int(df["completed_date"].isna().sum())
    df["priority"] = df["priority"].astype(str).str.strip().str.capitalize()
    df = df[df["priority"].isin(PRIORITIES)].copy()
    df["lead"] = (df["deadline_date"] - df["added_date"]).dt.days
    df["delay"] = (df["completed_date"] - df["deadline_date"]).dt.days
    df["duration"] = (df["completed_date"] - df["added_date"]).dt.days
    df = df[(df["lead"] >= 0) & (df["duration"] >= 0) & (df["duration"] <= 365)].copy()

    # Daily burden: number of tasks open on a given calendar day.
    days = pd.date_range(df["added_date"].min(), df["completed_date"].max(), freq="D")
    open_by_day = {}
    for d in days:
        open_by_day[d] = int(((df["added_date"] <= d) & (df["completed_date"] > d)).sum())
    df["open_on_add"] = df["added_date"].map(open_by_day).fillna(0).astype(int)
    df["lead_bucket"] = df["lead"].map(lambda v: bucket_label(v, LEAD_BUCKETS))
    df["burden_bucket"] = df["open_on_add"].map(lambda v: bucket_label(v, BURDEN_BUCKETS))
    df["is_weekend"] = (df["added_date"].dt.dayofweek >= 5).astype(int)
    df["is_late"] = (df["delay"] > 0).astype(int)
    return df, total, missing_completed


def feature_names(tasks: list[str]) -> list[str]:
    names: list[str] = []
    for t in tasks:
        names.append(f"task={t}")
    for p in PRIORITIES:
        if p != "High":
            names.append(f"priority={p}")
    for label, _, _ in LEAD_BUCKETS:
        if label != "1":
            names.append(f"bucket={label}")
    for label, _, _ in BURDEN_BUCKETS:
        if label != "3-5":
            names.append(f"burden={label}")
    names.append("is_weekend")
    return names


def design(df: pd.DataFrame, tasks: list[str], ref_task: str, names: list[str]) -> np.ndarray:
    rows = []
    for _, r in df.iterrows():
        row = []
        for name in names:
            if name.startswith("task="):
                value = 1.0 if r["task_id"] == name[5:] and name[5:] != ref_task else 0.0
            elif name.startswith("priority="):
                value = 1.0 if r["priority"] == name[9:] else 0.0
            elif name.startswith("bucket="):
                value = 1.0 if r["lead_bucket"] == name[7:] else 0.0
            elif name.startswith("burden="):
                value = 1.0 if r["burden_bucket"] == name[7:] else 0.0
            else:
                value = float(r["is_weekend"])
            row.append(value)
        rows.append(row)
    return np.asarray(rows, dtype=float)


def metrics(y: np.ndarray, p: np.ndarray) -> dict:
    return {
        "auc": round(float(roc_auc_score(y, p)), 4) if len(set(y.tolist())) > 1 else None,
        "accuracy": round(float(accuracy_score(y, (p >= .5).astype(int))), 4),
        "brier": round(float(brier_score_loss(y, p)), 4),
        "n": int(len(y)),
        "lateRate": round(float(y.mean()), 4),
    }


def main() -> None:
    args = parse_args()
    df, total, missing_completed = load_frame(args.dataset)
    tasks = sorted(df["task_id"].unique())
    task_names = df.drop_duplicates("task_id").set_index("task_id")["task"].to_dict()
    ref_task = df["task_id"].value_counts().index[0]

    task_stats = []
    for tid, sub in df.groupby("task_id"):
        by_priority = {}
        for pr in PRIORITIES:
            part = sub[sub["priority"] == pr]
            if part.empty:
                continue
            block = stats_block(part)
            block["estimatedMinutes"] = int(
                np.clip(block["duration"]["p50"] * 120, 30, 480)
            )
            by_priority[pr] = block
        overall = stats_block(sub)
        task_stats.append({
            "taskId": tid,
            "task": task_names[tid],
            "n": overall["n"],
            "lateRate": overall["lateRate"],
            "overall": overall,
            "byPriority": by_priority,
        })
    task_stats.sort(key=lambda s: s["n"], reverse=True)

    global_by_priority = {
        pr: stats_block(df[df["priority"] == pr]) for pr in PRIORITIES
    }
    burden_stats = []
    for label, _, _ in BURDEN_BUCKETS:
        burden_stats.append({
            "label": label,
            **stats_block(df[df["burden_bucket"] == label]),
        })
    lead_stats = []
    for label, _, _ in LEAD_BUCKETS:
        lead_stats.append({"label": label, **stats_block(df[df["lead_bucket"] == label])})

    names = feature_names(tasks)
    X = design(df, tasks, ref_task, names)
    y = df["is_late"].to_numpy()

    rng = np.random.default_rng(42)
    idx = rng.permutation(len(df))
    cut = int(len(df) * .75)
    tr, te = idx[:cut], idx[cut:]
    time_cut = (df["added_date"] < "2026-01-01").to_numpy()
    tr_t, te_t = np.where(time_cut)[0], np.where(~time_cut)[0]

    result: dict = {
        "referenceTask": ref_task,
        "referencePriority": "High",
        "referenceLeadBucket": "1",
        "referenceBurdenBucket": "3-5",
        "featureNames": names,
    }
    for label, (a, b) in {"random_split": (tr, te), "time_split": (tr_t, te_t)}.items():
        clf = LogisticRegression(max_iter=5000, C=1.0)
        clf.fit(X[a], y[a])
        result[label] = metrics(y[b], clf.predict_proba(X[b])[:, 1])
        result[label]["trainEnd"] = "" if label == "random_split" else "2025-12-31"
        result[label]["testStart"] = "" if label == "random_split" else "2026-01-01"

    final = LogisticRegression(max_iter=5000, C=1.0)
    final.fit(X, y)
    result["intercept"] = round(float(final.intercept_[0]), 6)
    result["coefficients"] = {
        n: round(float(c), 6) for n, c in zip(names, final.coef_[0])
    }
    result["leadBucketMapping"] = [
        {"label": l, "min": lo, "max": hi} for l, lo, hi in LEAD_BUCKETS
    ]
    result["burdenBucketMapping"] = [
        {"label": l, "min": lo, "max": hi} for l, lo, hi in BURDEN_BUCKETS
    ]

    artifact = {
        "version": "3.0.0",
        "trainedAt": datetime.now(timezone.utc).isoformat(),
        "dataset": {
            "source": args.dataset.name,
            "rows": total,
            "usedRows": int(len(df)),
            "droppedRows": total - int(len(df)),
            "missingCompletionDates": missing_completed,
            "dateRange": {
                "start": df["added_date"].min().strftime("%Y-%m-%d"),
                "end": df["completed_date"].max().strftime("%Y-%m-%d"),
            },
            "taskTypes": int(len(tasks)),
            "priorityCounts": {
                p: int((df["priority"] == p).sum()) for p in PRIORITIES
            },
            "lateRate": round(float(df["is_late"].mean()), 4),
        },
        "methodology": {
            "history": (
                "Empirical completion distributions per task AND priority. "
                "duration = completed - added; delay = completed - deadline; "
                "a positive delay is an extension."
            ),
            "priority": (
                "Priority is a real column in this dataset. Low-priority tasks "
                "were given longer deadlines and took longer, so the model uses "
                "the task x priority distribution instead of a fixed multiplier."
            ),
            "burden": (
                "open_on_add = number of tasks open on the day a task was added. "
                "This is the learned 'too many tasks' signal."
            ),
            "lateModel": (
                "Logistic regression on task, priority, lead bucket, burden "
                "bucket and weekend. No sleep/hours feature exists in the data."
            ),
            "capacity": (
                "Sleep quality and working hours come from the user's daily "
                "check-in. effectiveHours = workingHours * sleepFactor. This is "
                "a transparent rule, not a trained coefficient."
            ),
        },
        "priorityPercentiles": {"Low": .5, "Medium": .6, "High": .8, "Critical": .9},
        "sleepFactors": SLEEP_FACTORS,
        "capacityDefaults": {"workingHours": 8.0, "sleepQuality": "good"},
        "globalByPriority": global_by_priority,
        "global": stats_block(df),
        "burdenBuckets": burden_stats,
        "leadBuckets": lead_stats,
        "tasks": task_stats,
        "lateModel": result,
        "insights": {
            "burdenLateRates": {s["label"]: s["lateRate"] for s in burden_stats},
            "priorityLateRates": {p: global_by_priority[p]["lateRate"] for p in PRIORITIES},
            "notes": [
                f"{len(df)} usable rows, {len(tasks)} tasks, {df['is_late'].mean()*100:.1f}% late.",
                f"0-2 open tasks: {burden_stats[0]['lateRate']*100:.0f}% late; "
                f"11+ open tasks: {burden_stats[-1]['lateRate']*100:.0f}% late.",
                "Low priority tasks are given longer deadlines and are late more often; "
                "priority is learned, not assumed.",
            ],
        },
    }

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(artifact, indent=2), encoding="utf-8")

    print(f"rows {total} used {len(df)} tasks {len(tasks)} late {artifact['dataset']['lateRate']:.3f}")
    print("priority late:", artifact["insights"]["priorityLateRates"])
    print("burden late :", artifact["insights"]["burdenLateRates"])
    print("late model  :", result["time_split"])
    print("wrote", args.out)


if __name__ == "__main__":
    main()
