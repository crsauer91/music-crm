import { useState } from "react";
import type { Task, TaskLinkType } from "../../db/schema";
import * as live from "../../data/liveRepo";
import { errorMessage } from "../../api";
import { formatDay, formatTime } from "../../lib/live";
import { orNull, today } from "../common";
import { TimeInput } from "./common";

/** Checklist of tasks with done boxes, inline editing and a quick-add row. */
export function TaskList({
  tasks,
  onChanged,
  link,
  describe,
  showDone = true,
  addRow = true,
}: {
  tasks: Task[];
  onChanged: () => void;
  link?: { type: TaskLinkType; id: string } | null;
  describe?: (t: Task) => string | null;
  showDone?: boolean;
  addRow?: boolean;
}) {
  const [title, setTitle] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = today();
  const visible = showDone ? tasks : tasks.filter((t) => !t.doneAt);

  async function add() {
    if (!title.trim()) return;
    setError(null);
    try {
      await live.saveTask(null, { title: title.trim(), dueOn: orNull(dueOn), dueTime: null, remind: true, doneAt: null, linkType: link?.type ?? null, linkId: link?.id ?? null, notes: null });
      setTitle("");
      setDueOn("");
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <div>
      {visible.length > 0 && (
        <ul className="tasklist">
          {visible.map((t) =>
            editing === t.id ? (
              <TaskEditor
                key={t.id}
                task={t}
                onDone={() => {
                  setEditing(null);
                  onChanged();
                }}
              />
            ) : (
              <li key={t.id} className={t.doneAt ? "done" : ""}>
                <input
                  type="checkbox"
                  aria-label={`Done: ${t.title}`}
                  checked={!!t.doneAt}
                  onChange={async (e) => {
                    await live.setTaskDone(t.id, e.target.checked);
                    onChanged();
                  }}
                />
                <button className="task-title" onClick={() => setEditing(t.id)} title="Edit">
                  {t.title}
                </button>
                {describe?.(t) && <span className="pill">{describe(t)}</span>}
                <span className={`when ${!t.doneAt && t.dueOn && t.dueOn < now ? "overdue" : ""}`}>
                  {t.dueOn ? (t.dueOn === now ? "Today" : formatDay(t.dueOn, t.dueOn.slice(0, 4) !== now.slice(0, 4))) : ""}
                  {t.dueTime ? ` ${formatTime(t.dueTime)}` : ""}
                  {t.remind && t.dueOn && !t.doneAt ? " 🔔" : ""}
                </span>
              </li>
            ),
          )}
        </ul>
      )}
      {addRow && <div className="row quick-add">
        <input className="grow" aria-label="New task" placeholder="Add a task…" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
        <input type="date" aria-label="New task due date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
        <button onClick={add} disabled={!title.trim()}>
          Add
        </button>
      </div>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function TaskEditor({ task, onDone }: { task: Task; onDone: () => void }) {
  const [f, setF] = useState({ title: task.title, dueOn: task.dueOn ?? "", dueTime: task.dueTime ?? "", remind: task.remind, notes: task.notes ?? "" });
  return (
    <li className="task-edit">
      <div className="grid-form">
        <label className="field wide">
          <span>Task</span>
          <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus />
        </label>
        <label className="field">
          <span>Due</span>
          <input type="date" value={f.dueOn} onChange={(e) => setF({ ...f, dueOn: e.target.value })} />
        </label>
        <label className="field">
          <span>Time (optional)</span>
          <TimeInput value={f.dueTime} onChange={(v) => setF({ ...f, dueTime: v })} />
        </label>
        <label className="check">
          <input type="checkbox" checked={f.remind} onChange={(e) => setF({ ...f, remind: e.target.checked })} />
          Remind me {f.dueTime ? "at that time" : "at 9 AM that day"}
        </label>
        <label className="field wide">
          <span>Notes</span>
          <textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </label>
      </div>
      <div className="row" style={{ marginTop: "0.4rem" }}>
        <button
          className="primary"
          disabled={!f.title.trim()}
          onClick={async () => {
            await live.saveTask(task.id, {
              title: f.title.trim(),
              dueOn: orNull(f.dueOn),
              dueTime: f.dueOn ? orNull(f.dueTime) : null,
              remind: f.remind,
              doneAt: task.doneAt,
              linkType: task.linkType,
              linkId: task.linkId,
              notes: orNull(f.notes),
            });
            onDone();
          }}
        >
          Save
        </button>
        <button onClick={onDone}>Cancel</button>
        <button
          className="danger"
          onClick={async () => {
            await live.deleteTask(task.id);
            onDone();
          }}
        >
          Delete
        </button>
      </div>
    </li>
  );
}
