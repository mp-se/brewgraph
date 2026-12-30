/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

// The subset of the `regression` package this app uses.
declare module 'regression' {
  export type DataPoint = [number, number]

  export interface Options {
    order?: number
    precision?: number
  }

  export interface Result {
    points: DataPoint[]
    predict: (x: number) => DataPoint
    equation: number[]
    r2: number
    string: string
  }

  const regression: {
    linear: (data: DataPoint[], options?: Options) => Result
  }
  export default regression
}
