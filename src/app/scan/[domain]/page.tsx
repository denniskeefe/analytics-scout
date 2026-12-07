import type { Metadata } from "next";
import { Suspense } from "react";
import { Intro } from "@/app/page";
import { ScanApp } from "@/components/ScanApp";

/** Decodes the path segment, leaving malformed input as it is for ScanApp to reject. */
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export async function generateMetadata({
  params,
}: PageProps<"/scan/[domain]">): Promise<Metadata> {
  const { domain } = await params;
  return { title: `${decodeSegment(domain)} · Analytics Scout` };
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
  return <ScanApp key={domain} initialDomain={decodeSegment(domain)} />;
}
