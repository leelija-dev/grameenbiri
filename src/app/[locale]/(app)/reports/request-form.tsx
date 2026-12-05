"use client";

import { Button, Input, Label } from "@/components";
import { useState } from "react";

import { requestReportAction } from "./actions";

type ReportOpt = { key: string; label: string; needs: string[] };
type NamedOpt = { id: string; label: string };

/**
 * Report request form: report picker drives which params show (from/to for
 * time ranges, record/agent/week for the pointed reports). Server
 * re-validates every required param again.
 */
export function ReportRequestForm({
  reports,
  records,
  agents,
  labels,
}: {
  reports: ReportOpt[];
  records: NamedOpt[];
  agents: NamedOpt[];
  labels: {
    pickReport: string;
    pickFormat: string;
    formatXlsx: string;
    formatPdf: string;
    from: string;
    to: string;
    record: string;
    agent: string;
    week: string;
    generate: string;
    select: string;
  };
}) {
  const [reportKey, setReportKey] = useState(reports[0]?.key ?? "");
  const selected = reports.find((r) => r.key === reportKey);
  const needs = selected?.needs ?? [];
  const needsRange = !needs.length || selected?.key !== "weekly_register";

  // Lazy init: Date.now() is impure in render (react-hooks/purity).
  const [range] = useState(() => ({
    today: new Date().toISOString().slice(0, 10),
    monthAgo: new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10),
  }));

  return (
    <form
      action={requestReportAction}
      className="rounded-2xl border border-border bg-card p-5"
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="rp-key">{labels.pickReport}</Label>
          <select
            id="rp-key"
            name="reportKey"
            value={reportKey}
            onChange={(e) => setReportKey(e.target.value)}
            className="h-10 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm"
          >
            {reports.map((r) => (
              <option key={r.key} value={r.key}>
                {r.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="rp-format">{labels.pickFormat}</Label>
          <select
            id="rp-format"
            name="format"
            defaultValue="xlsx"
            className="h-10 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value="xlsx">{labels.formatXlsx}</option>
            <option value="pdf">{labels.formatPdf}</option>
          </select>
        </div>

        {needsRange ? (
          <>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor="rp-from">{labels.from}</Label>
              <Input id="rp-from" name="from" type="date" defaultValue={range.monthAgo} />
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor="rp-to">{labels.to}</Label>
              <Input id="rp-to" name="to" type="date" defaultValue={range.today} />
            </div>
          </>
        ) : null}

        {needs.includes("recordId") ? (
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="rp-record">{labels.record}</Label>
            <select
              id="rp-record"
              name="recordId"
              required
              defaultValue=""
              className="h-10 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="">{labels.select}</option>
              {records.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {needs.includes("agentId") ? (
          <>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor="rp-agent">{labels.agent}</Label>
              <select
                id="rp-agent"
                name="agentId"
                required
                defaultValue=""
                className="h-10 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm"
              >
                <option value="">{labels.select}</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor="rp-week">{labels.week}</Label>
              <Input id="rp-week" name="weekStart" type="date" required />
            </div>
          </>
        ) : null}
      </div>

      <div className="mt-4 flex justify-end">
        <Button type="submit">{labels.generate}</Button>
      </div>
    </form>
  );
}
