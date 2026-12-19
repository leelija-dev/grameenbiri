"use client";

import { Tabs, TabsList, TabsTrigger } from "@/components";
import { Link } from "@/i18n/navigation";

import { RAW_TABS, type RawTab } from "./tab-config";

/**
 * URL-synced tab bar: the SERVER reads `?tab=` and renders exactly one
 * panel, so this component never holds an active state of its own - it only
 * links. Real anchors keep back/forward, refresh, copy-link and
 * middle-click working (Base UI's documented anchor pattern).
 */
export function RawTabs({ tab, labels }: { tab: RawTab; labels: Record<RawTab, string> }) {
  return (
    <Tabs value={tab}>
      <TabsList>
        {RAW_TABS.map((k) => (
          <TabsTrigger
            key={k}
            value={k}
            nativeButton={false}
            render={<Link href={`/stock/raw?tab=${k}`} />}
          >
            {labels[k]}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
