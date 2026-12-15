/**
 * Library tools for agents: projects and versions, stem export, presets, previews and MIDI mappings.
 * Each section below is owned by one feature; LIBRARY_TOOLS collects them.
 */
import type { AgentTool } from './args.ts';

// ---- projects + export_stems (section: PROJECTS) ----
const PROJECT_TOOLS: AgentTool[] = [];
// ---- end PROJECTS ----

// ---- presets + preview (section: PRESETS) ----
const PRESET_TOOLS: AgentTool[] = [];
// ---- end PRESETS ----

// ---- midi_map (section: MIDI) ----
const MIDI_TOOLS: AgentTool[] = [];
// ---- end MIDI ----

export const LIBRARY_TOOLS: AgentTool[] = [...PROJECT_TOOLS, ...PRESET_TOOLS, ...MIDI_TOOLS];
