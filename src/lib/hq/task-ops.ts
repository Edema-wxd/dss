import "server-only";
import * as data from "./data";
import { lagosToday, nextRepeat } from "./work";

type Actor = { id: number; name: string; email: string };

/**
 * completeTask's statements, for `batch()` alongside other changes: the task marked done (with
 * any other fields in `patch`, and its 12-week tactic ticked), the next copy when it repeats, and
 * the log line. `task` is the task as it will be once `patch` is applied.
 */
export function completeTaskStmts(task: data.Task, actor: Actor, patch: data.TaskInput = {}) {
  const next = nextRepeat(task.repeat, task.due, lagosToday());
  const stmts = [
    data.updateTaskStmt(task.id, { ...patch, status: "done" }),
    next
      ? data.createTaskStmt(
          {
            title: task.title,
            assigneeId: task.assigneeId,
            clientId: task.clientId,
            due: next,
            priority: task.priority,
            estimate: task.estimate,
            repeat: task.repeat,
            notes: task.notes,
            checklist: task.checklist.map((c) => ({ t: c.t, done: false })),
            sopId: task.sopId,
          },
          actor.id,
        ).stmt
      : null,
    data.auditStmt({ actor: actor.name, actorEmail: actor.email, action: "task.done", target: task.title, summary: `Done: ${task.title}${next ? `. Next one due ${next}` : ""}` }),
  ];
  return { stmts, next };
}

/**
 * Marks a task done, starts the next copy when it repeats, and logs it, in one round trip. Shared
 * by the app and the one-tap links in emails so both behave the same.
 */
export async function completeTask(task: data.Task, actor: Actor) {
  const { stmts, next } = completeTaskStmts(task, actor);
  await data.batch(stmts);
  return next;
}
