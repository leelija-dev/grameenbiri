import { cn } from "cn";
import { getTranslations } from "next-intl/server";

import { Spinner } from "../ui/spinner";

type LoadingStateProps = {
  label?: string;
  className?: string;
};

async function LoadingState({ label, className }: LoadingStateProps) {
  const t = await getTranslations("Chrome");
  const text = label ?? t("loading");
  return (
    <div
      data-slot="loading-state"
      role="status"
      aria-live="polite"
      className={cn(
        "flex min-h-40 flex-col items-center justify-center gap-3 text-muted-foreground",
        className,
      )}
    >
      <Spinner size="size-8" />
      <span className="text-sm">{text}</span>
    </div>
  );
}

export type { LoadingStateProps };
export { LoadingState };
