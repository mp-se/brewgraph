/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

export type Resource = 'context' | 'taps' | 'bottles';

export interface PublicDisplayContext {
  breweryName: string | null;
  logoUrl: string | null;
  theme: 'dark' | 'light' | 'chalkboard' | 'minimal';
  primaryColor: string | null;
}

export interface PublicLastPour {
  at: string;
  amount: number;
  volumeRemaining: number;
}

export interface PublicServing {
  servingSince: string;
  totalVolume: number;
  volumeRemaining: number;
  volumePoured: number;
  temperature: number | null;
  temperatureAt: string | null;
  pressure: number | null;
  pressureAt: string | null;
  lastPour: PublicLastPour | null;
}

export interface PublicTap {
  tapName: string;
  beerName?: string;
  style?: string;
  abv?: number;
  ibu?: number;
  ebc?: number;
  serving: PublicServing | null;
}

export interface PublicBottle {
  beerName: string;
  style?: string;
  abv?: number;
  ibu?: number;
  ebc?: number;
  bottleVolume: number;
  bottlesRemaining: number;
  totalBottleCount: number;
  availability: 'available';
}

const resourcePath: Record<Resource, string> = {
  context: 'd',
  taps: 't',
  bottles: 'b',
};

export function endpointUrl(resource: Resource, token?: string): string {
  const base = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '');
  const suffix = token ? `/${encodeURIComponent(token)}` : '';
  return `${base}/${resourcePath[resource]}${suffix}`;
}

export function fillPercent(serving: PublicServing): number {
  if (serving.totalVolume <= 0) return 0;
  return Math.max(0, Math.min(100, (serving.volumeRemaining / serving.totalVolume) * 100));
}

export function isStale(observedAt: string | null, now = Date.now()): boolean {
  return !observedAt || now - new Date(observedAt).getTime() > 10 * 60 * 1000;
}

/**
 * Inline style for the configured brand colour. It sets the primary text colour
 * too, so a theme's own text tint (dark uses a lighter blue) never shows beside it.
 */
export function brandStyle(context: PublicDisplayContext | null): Record<string, string> {
  const color = context?.primaryColor;
  if (!color) return {};
  const style: Record<string, string> = {
    '--display-primary': color,
    '--display-primary-text': color,
  };
  // Only the light and dark themes paint the header with the brand colour; the
  // others keep a transparent header and their own text colours.
  const headerText = context.theme === 'light' || context.theme === 'dark'
    ? readableTextColor(color) : null;
  if (headerText) {
    style['--display-header-text'] = headerText;
    style['--display-header-sub'] = headerText;
  }
  return style;
}

/** WCAG relative luminance of a #rgb or #rrggbb colour, or null if it is not one. */
export function relativeLuminance(hex: string): number | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two relative luminances. */
export function contrastRatio(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/**
 * White where it reaches 4.5:1 on the given background colour, otherwise black,
 * which then always does. Null when the colour cannot be parsed.
 */
export function readableTextColor(background: string): string | null {
  const lum = relativeLuminance(background);
  if (lum === null) return null;
  return contrastRatio(1, lum) >= 4.5 ? '#fff' : '#000';
}

/**
 * Where the deployment-replaceable `theme.css` lives: beside index.html. It is
 * resolved from this module's own URL (in assets/), not from the page URL, so it
 * is found the same way on every route, /public/<token>/bottles included.
 */
export function themeStylesheetUrl(moduleUrl: string): string {
  const path = '../theme.css';
  return new URL(path, moduleUrl).href;
}
