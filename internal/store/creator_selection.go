package store

import "regexp"

const CreatorHiddenKey = "benchmark.hidden.creator."
const CreatorSelectedKey = "benchmark.selected.creator."

// Older bundled accounts kept platform-prefixed IDs. New local accounts use
// random IDs. Require an explicit selection before resuming a bundled account.
const CreatorNeedsSelection = `(instr(id, platform || ':') = 1
	AND NOT EXISTS (SELECT 1 FROM settings WHERE key = 'benchmark.selected.creator.' || tracked_creators.id))`

const CreatorCanCollect = `NOT ` + CreatorNeedsSelection +
	` AND NOT EXISTS (SELECT 1 FROM settings WHERE key = 'benchmark.hidden.creator.' || tracked_creators.id)`

var DouyinProfile = regexp.MustCompile(`^https://www\.douyin\.com/user/[\w-]+/?(\?[^#]*)?$`)
