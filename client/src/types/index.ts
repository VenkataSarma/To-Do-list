export type Priority = 'Low' | 'Medium' | 'High' | 'Critical';
export type Status = 'Pending' | 'In Progress' | 'Completed' | 'Skipped';

export interface User {
  id: number;
  email: string;
  name?: string | null;
}

export interface Category {
  id: number;
  name: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TeamMemberUser {
  id: number;
  email: string;
  name?: string | null;
}

export interface TeamMember {
  id: number;
  teamId: number;
  userId: number;
  role: 'host' | 'member' | string;
  joinedAt: string;
  user?: TeamMemberUser;
}

export interface Team {
  id: number;
  name: string;
  createdById: number;
  createdAt: string;
  updatedAt?: string;
  myRole?: string;
  members?: TeamMember[];
  _count?: { tasks: number };
  createdBy?: TeamMemberUser;
}

export interface Task {
  id: number;
  userId: number;
  teamId?: number | null;
  team?: { id: number; name: string } | null;
  user?: TeamMemberUser;
  title: string;
  description?: string | null;
  categoryId?: number | null;
  category?: Category | null;
  priority: Priority;
  status: Status;
  startDate?: string | null;
  scheduledDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  estimatedDuration?: number | null;
  deadline?: string | null;
  progress: number;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
  isFirstTask?: boolean;
  willCompleteByDeadline?: boolean | null;
}

export interface DeadlineChangeRecord {
  id: number;
  taskId: number;
  previousDeadline: string | null;
  newDeadline: string | null;
  direction: 'EXTENDED' | 'SHORTENED' | 'REMOVED' | 'ADDED' | string;
  shiftMinutes: number;
  shiftDays: number;
  source: string;
  createdAt: string;
}

export interface RecommendationEventRecord {
  id: number;
  recommendationVersion: string;
  shownAt: string;
  originalDeadline: string | null;
  suggestedDeadline: string | null;
  suggestedExtensionMinutes: number;
  onTimeProbability: number | null;
  riskLevel: string | null;
  action: 'SHOWN' | 'DEADLINE_ACCEPTED' | 'DEADLINE_IGNORED' | 'NO_EXTENSION_NEEDED' | string;
  actionAt: string;
  outcome: string | null;
  outcomeAt: string | null;
  completedAt: string | null;
  wasLate: boolean | null;
}

export interface TaskTracking {
  postponementCount: number;
  postponedDays: number;
  deadlineChanges: DeadlineChangeRecord[];
  recommendationEvents: RecommendationEventRecord[];
}

export interface TaskSuggestion {
  title: string;
  source: 'saved' | 'catalog';
  sourceLabel: string;
  usageCount: number;
  taskId: string | null;
}

export interface ActivityLog {
  id: number;
  taskId?: number | null;
  taskTitleSnapshot: string;
  actionType: string;
  previousValue?: string | null;
  newValue?: string | null;
  timestamp: string;
}

export interface DashboardStats {
  total: number;
  completed: number;
  skipped: number;
  pending: number;
  inProgress: number;
  overdue: number;
  dueToday: number;
  completionRate: number;
}

export interface ProductivityData {
  daily: { label: string; date: string; completed: number }[];
  weekly: { label: string; completed: number }[];
  monthly: { label: string; completed: number }[];
}

export type DeadlineState = 'No Deadline' | 'Upcoming' | 'Due Soon' | 'Due Today' | 'Overdue' | 'Completed' | 'Completed Late' | 'Skipped';

// ---------------------------------------------------------------- intelligence

export interface DailyState {
  date: string;
  sleepQuality: string;
  workingHours: number;
}

export interface CheckInResponse {
  date: string;
  checkedIn: boolean;
  checkIn: DailyState | null;
}

export interface DayLoad {
  date: string;
  taskCount: number;
  minutes: number;
  highPriorityCount: number;
  titles: string[];
}

export interface CapacityAssessment {
  sleepQuality: string;
  sleepFactor: number;
  workingHours: number;
  effectiveHours: number;
  capacityMinutes: number;
  dueThatDay: number;
  dueMinutes: number;
  newTaskMinutes: number;
  plannedMinutes: number;
  overloadMinutes: number;
  overloadDays: number;
}

export interface RecommendationReason {
  code: string;
  title: string;
  detail: string;
  direction: 'increases' | 'decreases' | 'neutral';
  impactPoints: number;
}

export type ScheduleFit =
  | 'none'
  | 'incomplete'
  | 'past'
  | 'after_deadline'
  | 'too_short'
  | 'fits'
  | 'generous';

export interface ScheduleAssessment {
  status: ScheduleFit;
  label: string;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  scheduledMinutes: number | null;
  expectedMinutes: number;
  advice: string;
}

export interface HistoryAssessment {
  matched: boolean;
  source: 'dataset' | 'personal' | 'blended' | 'none';
  task: string | null;
  taskId: string | null;
  count: number;
  personalCount: number;
  personalOnTimeCount: number;
  lateRate: number | null;
  typicalDays: number | null;
  typicalExtensionDays: number | null;
  note: string;
}

export interface RecommendationWorkload {
  openTasks: number;
  overdue: number;
  dueSoon: number;
  highPriority: number;
  inProgress: number;
  plannedHours: number;
  teamOpenTasks?: number;
  teamOverdue?: number;
  teamDueSoon?: number;
}

export interface RecommendationPrediction {
  needsIntrospection: boolean;
  onTimeProbability: number;
  delayProbability: number;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  deadlineFit: 'none' | 'overdue' | 'tight' | 'matched' | 'comfortable';
  expectedDurationDays: number;
  expectedDurationLabel: string;
  durationRangeDays: [number, number];
  durationRangeLabel: string;
  expectedCompletionDate: string | null;
  suggestedDeadline: string | null;
  suggestedExtensionDays: number;
  suggestedExtensionMinutes: number;
  suggestedExtensionLabel: string;
  deadlineAdvice: string;
  confidence: 'low' | 'medium' | 'high';
  dataPointsUsed: number;
  burdenBucket: string;
  burdenLateRate: number;
  capacity: CapacityAssessment;
}

export interface Recommendation {
  engine: {
    name: string;
    version: string;
    trainedAt: string;
    dataset: {
      source: string;
      rows: number;
      usedRows: number;
      droppedRows: number;
      missingCompletionDates: number;
      dateRange: { start: string; end: string };
      taskTypes: number;
      priorityCounts: Record<string, number>;
      lateRate: number;
    };
    models: {
      late: string;
      history: string;
      burden: string;
      capacity: string;
    };
    metrics: {
      lateAuc: number | null;
      lateAccuracy: number | null;
      lateBrier: number | null;
    };
  };
  input: {
    title: string;
    priority: string;
    leadDays: number | null;
    createdAt: string;
    deadline: string | null;
  };
  prediction: RecommendationPrediction;
  reasons: RecommendationReason[];
  history: HistoryAssessment;
  schedule: ScheduleAssessment;
  workload: RecommendationWorkload;
  daily: DailyState | null;
  dayLoad: DayLoad;
}

export interface AtRiskTask {
  task: Task;
  prediction: RecommendationPrediction;
  input: Recommendation['input'];
  reasons: RecommendationReason[];
  history: HistoryAssessment;
  schedule: ScheduleAssessment;
  workload: RecommendationWorkload;
  daily: DailyState | null;
  dayLoad: DayLoad;
}

export interface AtRiskResponse {
  generatedAt: string;
  model: {
    name: string;
    version: string | null;
    metrics: Recommendation['engine']['metrics'] | null;
    dataset: Recommendation['engine']['dataset'] | null;
  };
  evaluated: number;
  count: number;
  minProbability: number;
  daily: DailyState | null;
  tasks: AtRiskTask[];
}
