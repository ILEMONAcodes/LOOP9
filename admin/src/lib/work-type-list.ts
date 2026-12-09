import type { ProjectWorkType } from "./api/types";

/**
 * The built-in work types (§6A) shared by the project form, the Job Titles
 * modal and the employee profile badge. `labelKey` indexes
 * `dashboard.projectForm.workTypeOptions`.
 */
export interface WorkTypeDef {
  value: ProjectWorkType;
  labelKey: "wdvs" | "painting" | "renovation" | "demontage" | "other";
  /** Accent used by badges/list icons. */
  color: string;
}

export const WORK_TYPES: WorkTypeDef[] = [
  { value: "wdvs", labelKey: "wdvs", color: "#3c6ee6" },
  { value: "painting", labelKey: "painting", color: "#d68936" },
  { value: "renovation", labelKey: "renovation", color: "#0ead69" },
  { value: "demolition", labelKey: "demontage", color: "#a30b0b" },
  { value: "other", labelKey: "other", color: "#8f969d" },
];
