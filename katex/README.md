# KaTeX Library

This directory contains the KaTeX library for math rendering.

## Files Included

- katex.min.css - KaTeX stylesheet
- katex.min.js - KaTeX JavaScript library
- fonts/ - the KaTeX webfonts (.woff2, .woff, .ttf) katex.min.css references,
  pulled from the official katex@0.16.9 npm package. Without these, KaTeX
  still renders correct math structure but falls back to the browser's
  default fonts.

## Usage

The KaTeX library is loaded locally to avoid CSP violations in Chrome extensions.
