import { ScanApp } from "@/components/ScanApp";

export default function Home() {
  return (
    <div className="space-y-8">
      <Intro />
      <ScanApp />
    </div>
  );
}

export function Intro() {
  return (
    <div className="space-y-2">
      <h1 className="text-2xl font-semibold tracking-tight">
        Find sites that share Google tracking IDs
      </h1>
      <p className="max-w-2xl text-muted">
        Enter a domain to find its Google Analytics, Tag Manager, Ads and AdSense IDs, then see
        which other domains use the same IDs, which is often a sign they have the same owner.
      </p>
    </div>
  );
}
