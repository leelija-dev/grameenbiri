"use client";

import { Tabs, TabsList, TabsTrigger } from "@/components";
import { Link } from "@/i18n/navigation";

import { PACKAGING_AGENTS_TABS, type PackagingAgentsTab } from "./tab-config";

/**
 * URL-synced tab bar (the Stock menus' pattern): the SERVER reads `?tab=`
 * and renders exactly one panel, so this component only links - never holds
 * active state. Real anchors keep back/forward, refresh and copy-link
 * working.
 */
export function PackagingAgentsTabs({
  tab,
  labels,
}: {
  tab: PackagingAgentsTab;
  labels: Record<PackagingAgentsTab, string>;
}) {
  return (
    <Tabs value={tab}>
      <TabsList>
        {PACKAGING_AGENTS_TABS.map((k) => (
          <TabsTrigger
            key={k}
            value={k}
            nativeButton={false}
            render={<Link href={`/packaging-agents?tab=${k}`} />}
          >
            {labels[k]}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
