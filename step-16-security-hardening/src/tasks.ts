import { kvKey, type TenantContext } from "./tenant";

export type McpTaskStatus =
  | "working"
  | "input_required"
  | "completed"
  | "failed"
  | "cancelled";

export interface McpTaskRecord {
  taskId: string;
  workflowId: string;
  orgId: string;
  userId: string;
  title: string;
  status: McpTaskStatus;
  createdAt: string;
  updatedAt: string;
  statusMessage?: string;
}

export async function saveTask(
  kv: KVNamespace,
  task: McpTaskRecord,
): Promise<void> {
  await kv.put(kvKey(task.orgId, `task:${task.taskId}`), JSON.stringify(task));
  const indexKey = kvKey(task.orgId, "tasks:index");
  const existing = (await kv.get(indexKey, "json")) as string[] | null;
  const ids = Array.isArray(existing) ? existing : [];
  if (!ids.includes(task.taskId)) {
    ids.unshift(task.taskId);
    await kv.put(indexKey, JSON.stringify(ids.slice(0, 100)));
  }
}

export async function loadTask(
  kv: KVNamespace,
  orgId: string,
  taskId: string,
): Promise<McpTaskRecord | null> {
  const raw = await kv.get(kvKey(orgId, `task:${taskId}`), "json");
  return raw && typeof raw === "object" ? (raw as McpTaskRecord) : null;
}

export async function listCompanyTasks(
  kv: KVNamespace,
  tenant: TenantContext,
): Promise<McpTaskRecord[]> {
  const indexKey = kvKey(tenant.orgId, "tasks:index");
  const ids = ((await kv.get(indexKey, "json")) as string[] | null) ?? [];
  const tasks: McpTaskRecord[] = [];
  for (const id of ids.slice(0, 25)) {
    const t = await loadTask(kv, tenant.orgId, id);
    if (t) tasks.push(t);
  }
  return tasks;
}
