import { useId, useState, type ReactNode } from "react";
import type { Tag } from "../db/schema";

/** Tag chips with remove buttons and an input that adds an existing or new tag. */
export function TagPicker({
  all,
  selected,
  onAdd,
  onRemove,
  placeholder = "Add tag…",
}: {
  all: Tag[];
  selected: ReadonlySet<string>;
  onAdd: (name: string) => void;
  onRemove: (tagId: string) => void;
  placeholder?: string;
}) {
  const [text, setText] = useState("");
  const listId = useId();
  const submit = () => {
    if (text.trim()) onAdd(text.trim());
    setText("");
  };
  return (
    <div className="tags">
      {all
        .filter((t) => selected.has(t.id))
        .map((t) => (
          <span className="chip" key={t.id}>
            {t.name}
            <button type="button" aria-label={`Remove ${t.name}`} onClick={() => onRemove(t.id)}>
              ×
            </button>
          </span>
        ))}
      <input
        className="tag-input"
        list={listId}
        value={text}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            submit();
          }
        }}
        onBlur={submit}
      />
      <datalist id={listId}>
        {all
          .filter((t) => !selected.has(t.id))
          .map((t) => (
            <option key={t.id} value={t.name} />
          ))}
      </datalist>
    </div>
  );
}

export function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={wide ? "field wide" : "field"}>
      <span>{label}</span>
      {children}
    </label>
  );
}

/** Turns "" into null for optional text columns. */
export const orNull = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

/** Today's date on this computer (local time, not UTC), as YYYY-MM-DD. */
export const today = () => localDate(new Date());

export const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function ScoreBadge({ score }: { score: number }) {
  const tier = score >= 70 ? "hot" : score >= 40 ? "warm" : score >= 15 ? "mild" : "cold";
  return <span className={`score score-${tier}`}>{score}</span>;
}
