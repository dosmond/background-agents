"use client";

import { useId, useState } from "react";
import {
  setSessionMessagePreferences,
  useSessionMessagePreferences,
} from "@/hooks/use-session-message-preferences";
import { Switch } from "@/components/ui/switch";

/** The person's "Messages between sessions" setting: automatic delivery, or off. */
export function SessionMessagesSettings() {
  const switchId = useId();
  const { preferences, error: loadError, mutate } = useSessionMessagePreferences();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  async function save(automatic: boolean) {
    setSaving(true);
    setSaveError("");
    try {
      await mutate(await setSessionMessagePreferences({ mode: automatic ? "automatic" : "off" }), {
        revalidate: false,
      });
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-6">
      <div>
        <h2 className="text-lg font-medium">Session messages</h2>
        <p className="text-sm text-muted-foreground">
          Agents can send short messages to other sessions you have access to, for example to tell a
          related session that something it depends on changed.
        </p>
      </div>
      <div className="space-y-2 rounded-sm border border-border p-4">
        <div className="flex items-center gap-2 text-sm">
          <Switch
            id={switchId}
            checked={preferences ? preferences.mode === "automatic" : false}
            disabled={!preferences || saving}
            onCheckedChange={(checked) => void save(checked)}
          />
          <label htmlFor={switchId}>Deliver messages between sessions automatically</label>
        </div>
        <p className="text-xs text-muted-foreground">
          When on, a message joins the receiving session&apos;s queue: it waits while that agent is
          busy and starts its next turn when it is idle. Agents can send one session at most a few
          messages an hour, so two agents cannot keep each other going. When off, your agents can
          message only their own parent and child sessions, and other people&apos;s agents cannot
          message yours.
        </p>
        {(saveError || loadError) && (
          <p role="alert" className="text-sm text-destructive">
            {saveError || "Could not load session message preferences."}
          </p>
        )}
      </div>
    </section>
  );
}
