# @brewgraph/core

Shared, framework-neutral client-side domain logic for BrewGraph products.

Current modules:

- Integration payload preview and template rendering
- Plain-language labels for an integration target's last failure category
- Importing a Brewer's Friend brew session: field mapping, import marker, duplicate lookup, failure messages
- BeerXML parsing
- Cursor and numbered pagination helpers
- Brewing calculations and unit conversions
- Device-status field extraction and capability detection
- Device assignment eligibility and endpoint selection
- Framework-neutral record sorting
- Decimal precision helpers and schema-error summaries
- Shared API-contract integration and settings identifiers
- Moving-average telemetry filtering
- Text truncation and relative/duration time formatting
- Generic active-reading statistics
- Gravity telemetry-series transformations
- Keg pour history: level series, daily totals, grouping by day and summary
- Bounded gravity-formula parsing, evaluation, calibration fitting and profile serialization
- Yeast library matching: comparison normalisation, certain product-id match, manufacturer filter, suggestions
- Refreshing a batch from Brewfather: the empty-field diff of a batch against its Brewfather counterpart
- Fermentation payload normalization
- Fermentation-step parsing, serialization, and scheduling

Do not add Vue components, Pinia stores, UI-library imports, authentication,
network clients, or product-specific API calls here. Keep those concerns in
the consuming application and expose only portable types, calculations,
parsers, and transformations from this package.
