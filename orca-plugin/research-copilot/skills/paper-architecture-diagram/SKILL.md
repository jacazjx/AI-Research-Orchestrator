---
name: paper-architecture-diagram
description: Create editable paper architecture diagrams, method overviews, and mechanism schematics from supplied technical sources.
---

# Paper architecture diagram

Use for a paper's system or model architecture, method pipeline, or mechanism schematic. Use paper-figures-tables for quantitative plots and data tables. The diagram translates the approved method; it does not propose or silently change the architecture.

1. Read the relevant method passage, sketch, or code. Identify the one mechanism the reader should understand. List the essential modules and scopes, then trace what passes between modules, in which direction, and under what condition. Keep the manuscript's names and symbols. Flag ambiguous paths or text/code discrepancies rather than inventing an edge.
2. Plan the layout from that topology. Use containers for meaningful boundaries and a consistent reading direction. Differentiate edge meanings with clear labels or line styles; if paths differ between phases, such as training and inference, separate them visually or name the phase on each path. Never draw parallel branches as sequential, or an optional branch as mandatory. Use focused callouts for the novel part instead of depicting every implementation detail.
3. Deliver one canonical editable source: native elements and connectors in .drawio by default, or SVG with live text and grouped elements when requested or when SVG is the better available editable format. Export the requested PDF or SVG only when supported by available tools. Do not require image generation, external uploads, or third-party scripts.
4. Check the diagram against the source: modules, edges, ordering, labels, and phase boundaries. Render when possible and inspect at the final page width for small labels, overlapping edges, ambiguous crossings, and clipping. Return the source, any requested export, and the unresolved points; do not report a visual check if no render was inspected.

[Workflow reference](https://github.com/plbbl/academic-diagram-skill). Original ResearchCopilot implementation; no upstream example figures, scripts, or text bundled.
