import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Button,
} from "@/components";

type RateRow = {
  id: string;
  consumptionPerPic: { toString(): string };
  effectiveFrom: Date;
  createdBy?: { name: string } | null;
};

/**
 * Compact rate-history peek (PLAN §5.2): the current rate is a column on
 * the row; this dialog shows the effective-dated history so past records
 * can be audited against the rate that applied then.
 */
export function RateHistory({ rates }: { rates: RateRow[] }) {
  if (rates.length === 0) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <Dialog>
      <DialogTrigger render={<Button size="sm" variant="ghost" className="text-xs">↗</Button>} />
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Rate history</DialogTitle>
        </DialogHeader>
        <ul className="flex flex-col gap-2 text-sm">
          {rates.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 border-b border-border/50 pb-2 last:border-0">
              <span className="text-muted-foreground">
                {r.effectiveFrom.toLocaleDateString()}{" "}
                {r.createdBy ? `· ${r.createdBy.name}` : ""}
              </span>
              <span className="font-mono">{r.consumptionPerPic.toString()}</span>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
