import type { Metadata } from "next";

export const metadata: Metadata = { title: "Terms & privacy · Analytics Scout" };

export default function Terms() {
  return (
    <article className="max-w-2xl space-y-5 text-sm leading-6">
      <h1 className="text-2xl font-semibold tracking-tight">Terms &amp; privacy</h1>

      <h2 className="text-base font-semibold">What this tool does</h2>
      <p>
        Analytics Scout is a passive open-source intelligence (OSINT) tool. It fetches the public
        pages of the domain you enter, as an ordinary visitor would, and reads the Google tracking
        identifiers they contain. It then asks third-party data providers which other domains
        have been seen using the same identifiers.
      </p>

      <h2 className="text-base font-semibold">Accuracy</h2>
      <p>
        Results come from third-party data and may be incomplete, out of date or wrong. Sharing a
        tracking ID suggests, but does not prove, that two sites are related. Don&apos;t rely on
        these results alone for decisions about people or organizations.
      </p>

      <h2 className="text-base font-semibold">Acceptable use</h2>
      <p>
        Use this tool lawfully and in line with the terms of the data providers it queries. Don&apos;t
        use it to harass anyone or to overload the sites you scan. Scans are rate-limited.
      </p>

      <h2 className="text-base font-semibold">Privacy</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>We don&apos;t keep a record of who scanned which domain.</li>
        <li>
          Your IP address is used only for short-lived rate-limit counters and is sent to
          Cloudflare Turnstile to check you&apos;re not a bot.
        </li>
        <li>
          Scan results from free providers are cached for 24 hours and can be viewed by anyone who
          opens the same scan link.
        </li>
        <li>
          API keys you add are kept in your browser until you close the tab, or until you remove
          them if you choose to remember them. They are sent to our server only when you ask to
          check a scan&apos;s IDs with them, and are never logged or stored there. Results from
          your keys are never cached or shown to anyone else.
        </li>
        <li>
          When our free lookup quota runs out, your browser contacts HackerTarget directly, which
          shares your IP address with them.
        </li>
      </ul>

      <h2 className="text-base font-semibold">No warranty</h2>
      <p>The service is provided as is, without warranty of any kind, and may change or stop at any time.</p>
    </article>
  );
}
