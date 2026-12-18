import { useState, type FormEvent } from "react";
import { errorMessage } from "../api";

/** Asks for the passphrase of an encrypted backup. `onSubmit` throws on a wrong passphrase. */
export function PassphraseDialog({ label, onSubmit, onCancel }: { label: string; onSubmit: (passphrase: string) => Promise<void>; onCancel: () => void }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!value || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(value);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="passphrase-title">
      <form className="modal" onSubmit={submit}>
        <h2 id="passphrase-title">Encrypted backup</h2>
        <p>
          The backup from {label} is encrypted with a passphrase this computer doesn't know. Enter the backup passphrase that was set
          when it was made.
        </p>
        <input
          type="password"
          autoFocus
          aria-label="Backup passphrase"
          placeholder="Backup passphrase"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          style={{ width: "100%" }}
        />
        {error && <p className="error">{error}</p>}
        <div className="row" style={{ marginTop: "1rem", justifyContent: "flex-end" }}>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button className="primary" type="submit" disabled={!value || busy}>
            {busy ? "Opening…" : "Open backup"}
          </button>
        </div>
      </form>
    </div>
  );
}
