# Analytics Scout

A public OSINT tool that finds the Google tracking identifiers a website uses and finds other domains that share them, as a signal of common ownership.

## Language

### Scanning

**Target Domain**:
The domain a user submits to be scanned.
_Avoid_: input, site, URL

**Scan**:
One run of extracting Tracking IDs from a Target Domain and looking up their Related Domains.
_Avoid_: search, check, job

### Identifiers

**Tracking ID**:
An identifier string from the Google family (UA-, G-, GT-, GTM-, AW-, DC-, ca-pub-) that ties a page to a Google account or property.
_Avoid_: analytics ID, measurement ID, property ID, tag ID

**Tag**:
The snippet or script on a page that loads one or more Tracking IDs.
_Avoid_: pixel, code, snippet

**Container**:
A Google Tag Manager container (identified by a GTM- Tracking ID) that can itself configure further Tracking IDs.
_Avoid_: GTM, workspace

### Lookup

**Related Domain**:
Another domain that a Lookup Provider reports as using the same Tracking ID as the Target Domain.
_Avoid_: sibling, match, associated site

**Lookup Provider**:
An external data source that, given a Tracking ID, returns domains known to use it.
_Avoid_: API, source, backend
