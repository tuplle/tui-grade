// Tests must never read or write the developer's real tui-grade data directory (it holds settings.json and runs).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.TUI_GRADE_DATA_DIR = mkdtempSync(join(tmpdir(), 'tui-grade-test-data-'));
