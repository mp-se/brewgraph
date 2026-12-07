/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

/**
 * Framework-neutral BrewGraph domain logic.
 *
 * This package deliberately has no Vue, Pinia, UI-library, HTTP-client, auth,
 * or product-specific API dependencies. Applications provide those at their
 * boundaries and consume the types and transformations exported here.
 */

export * from './integrations/integrationPreview'
export * from './import-export/beerXml'
export * from './import-export/brewfatherRefresh'
export * from './utilities/pagination'
export * from './calculations/units'
export * from './calculations/movingAverage'
export * from './fermentation/dryHops'
export * from './fermentation/steps'
export * from './utilities/textTime'
export * from './analytics/readingStats'
export * from './analytics/gravitySeries'
export * from './pourHistory'
export * from './devices/detect'
export * from './devices/assignment'
export * from './utilities/sorting'
export * from './utilities/precision'
export * from './validation/errorSummary'
export * from './integrations/types'
export * from './integrations/failureLabel'
export * from './integrations/brewersFriend'
export * from './settings/formats'
export * from './gravityFormula'
export * from './url'
export * from './vessels/resolvedBeer'
export * from './yeast/yeastMatching'
export * from './yeast/yeastImport'
