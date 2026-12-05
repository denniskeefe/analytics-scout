# Hybrid Lookup Provider model: free providers server-side, paid providers bring-your-own-key

Analytics Scout is a public tool with no accounts, so any Lookup Provider that charges per query would make the operator pay for every anonymous visitor's lookups. We therefore run only free Lookup Providers with server-side credentials, and run paid Lookup Providers only when the user supplies their own API key, which is kept in the user's browser, passed through the server for that single request, and never logged or stored.

Results obtained with a user's own key are never written to the shared cache. Otherwise one user's paid lookups would be served free to everyone else, and the major paid providers (DNSlytics, PublicWWW, BuiltWith) forbid redistributing their data.

## Consequences

- Coverage for users without their own keys is limited to what the free providers return, which is sparse for GA4 (`G-`) IDs.
- The shared cache only ever contains results from free, server-side providers.
- When the server's free-provider quota is exhausted, the user's browser calls the free provider directly. Those results are not written to the shared cache either, because the server cannot verify them.
