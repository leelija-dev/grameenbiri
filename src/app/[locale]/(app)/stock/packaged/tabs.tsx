"use client";

import { Tabs, TabsList, TabsTrigger } from "@/components";
import { Link } from "@/i18n/navigation";

import { PACKAGED_TABS, type PackagedTab } from "./tab-config";

/**
 * URL-synced tab bar (the Raw Material pattern): the SERVER reads `?tab=`
 * and renders exactly one panel, so this component only links - never holds
 * active state. Real anchors keep back/forward, refresh and copy-link
 * working.
 */
export function PackagedTabs({
  tab,
  labels,
}: {
  tab: PackagedTab;
  labels: Record<PackagedTab, string>;
}) {
  return (
    <Tabs value={tab}>
      <TabsList>
        {PACKAGED_TABS.map((k) => (
          <TabsTrigger
            key={k}
            value={k}
            nativeButton={false}
            render={<Link href={`/stock/packaged?tab=${k}`} />}
          >
            {labels[k]}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
