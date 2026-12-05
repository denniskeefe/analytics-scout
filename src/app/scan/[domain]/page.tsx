import type { Metadata } from "next";
import { Suspense } from "react";
import { Intro } from "@/app/page";
import { ScanApp } from "@/components/ScanApp";

export async function generateMetadata({
  params,
}: PageProps<"/scan/[domain]">): Promise<Metadata> {
  const { domain } = await params;
  return { title: `${decodeURIComponent(domain)} · Analytics Scout` };
}

export default function ScanPage({ params }: PageProps<"/scan/[domain]">) {
  return (
    <div className="space-y-8">
      <Intro />
      <Suspense fallback={<ScanApp />}>
        <ScanWithDomain params={params} />
      </Suspense>
    </div>
  );
}

async function ScanWithDomain({ params }: { params: PageProps<"/scan/[domain]">["params"] }) {
  const { domain } = await params;
  return <ScanApp key={domain} initialDomain={decodeURIComponent(domain)} />;
}
