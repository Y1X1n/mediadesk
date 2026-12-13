package edit

import (
	"sort"
	"strings"
	"unicode"
)

// Span is a half-open rune range inside a cue's text.
type Span struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

// FindFillerSpans finds configured filler words in text and returns rune
// offsets. CJK fillers match literally (no word boundaries exist); ASCII
// fillers require non-word boundaries so "um" does not match "album".
func FindFillerSpans(text string, words []string) []Span {
	runes := []rune(text)
	if len(runes) == 0 || len(words) == 0 {
		return nil
	}
	type candidate struct {
		Span
		length int
	}
	candidates := []candidate{}
	for _, raw := range words {
		word := strings.TrimSpace(raw)
		if word == "" {
			continue
		}
		pattern := []rune(word)
		if len(pattern) == 0 || len(pattern) > len(runes) {
			continue
		}
		asciiWord := isASCIIWord(word)
		for i := 0; i+len(pattern) <= len(runes); i++ {
			if !equalFoldRunes(runes[i:i+len(pattern)], pattern) {
				continue
			}
			if asciiWord {
				if i > 0 && isWordRune(runes[i-1]) {
					continue
				}
				if i+len(pattern) < len(runes) && isWordRune(runes[i+len(pattern)]) {
					continue
				}
			}
			// 那个/这个 double as demonstratives ("那个内容"). Only treat them
			// as fillers when followed by punctuation/space/end, so the default
			// word list does not mangle normal sentences.
			if isAmbiguousFiller(word) && i+len(pattern) < len(runes) && isCJKRune(runes[i+len(pattern)]) {
				continue
			}
			candidates = append(candidates, candidate{
				Span:   Span{Start: i, End: i + len(pattern)},
				length: len(pattern),
			})
		}
	}
	if len(candidates) == 0 {
		return nil
	}
	// Prefer longer words at the same start (嗯嗯 before 嗯), then merge.
	sort.SliceStable(candidates, func(i, j int) bool {
		if candidates[i].Start == candidates[j].Start {
			return candidates[i].length > candidates[j].length
		}
		return candidates[i].Start < candidates[j].Start
	})
	out := make([]Span, 0, len(candidates))
	for _, c := range candidates {
		if len(out) == 0 || c.Start >= out[len(out)-1].End {
			out = append(out, c.Span)
			continue
		}
		if c.End > out[len(out)-1].End {
			out[len(out)-1].End = c.End
		}
	}
	return out
}

func isASCIIWord(s string) bool {
	for _, r := range s {
		if r > unicode.MaxASCII {
			return false
		}
	}
	return true
}

func isWordRune(r rune) bool {
	return r == '_' || unicode.IsLetter(r) || unicode.IsDigit(r)
}

func isCJKRune(r rune) bool {
	return unicode.Is(unicode.Han, r) || unicode.Is(unicode.Hiragana, r) || unicode.Is(unicode.Katakana, r)
}

func isAmbiguousFiller(word string) bool {
	switch word {
	case "那个", "这个":
		return true
	}
	return false
}

func equalFoldRunes(a, b []rune) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if unicode.ToLower(a[i]) != unicode.ToLower(b[i]) {
			return false
		}
	}
	return true
}

func offsetToMs(offset, total int, startMs, endMs int64) int64 {
	if total <= 0 || endMs <= startMs {
		return startMs
	}
	return startMs + (endMs-startMs)*int64(offset)/int64(total)
}

func trimCueText(s string) string {
	s = strings.TrimSpace(s)
	s = strings.Trim(s, " \t\r\n，。、；：,.!?;:")
	return strings.Join(strings.Fields(s), " ")
}

// splitCueBySpans splits one cue around text spans and maps each kept text
// fragment onto a proportional time range. Removals are padded and clamped to
// the cue. The first kept fragment keeps the original cue ID.
func splitCueBySpans(cue Cue, spans []Span, paddingMs int64, reason string) ([]Cue, []Removal) {
	runes := []rune(cue.Text)
	total := len(runes)
	if total == 0 || len(spans) == 0 {
		return []Cue{cue}, nil
	}
	spans = MergeSpans(spans)
	type segment struct {
		removal         Range
		spanStartOffset int
		spanEndOffset   int
	}
	segments := make([]segment, 0, len(spans))
	removals := make([]Removal, 0, len(spans))
	for _, sp := range spans {
		startMs := offsetToMs(sp.Start, total, cue.StartMs, cue.EndMs)
		endMs := offsetToMs(sp.End, total, cue.StartMs, cue.EndMs)
		removal, ok := ClampRange(ExpandRange(Range{StartMs: startMs, EndMs: endMs}, paddingMs), cue.EndMs)
		if !ok {
			removal = Range{StartMs: cue.StartMs, EndMs: cue.EndMs}
		}
		if removal.StartMs < cue.StartMs {
			removal.StartMs = cue.StartMs
		}
		segments = append(segments, segment{removal: removal, spanStartOffset: sp.Start, spanEndOffset: sp.End})
		removals = append(removals, Removal{Range: removal, Reason: reason})
	}

	kept := []Cue{}
	cursorOffset := 0
	cursorMs := cue.StartMs
	for _, seg := range segments {
		text := trimCueText(string(runes[cursorOffset:seg.spanStartOffset]))
		if text != "" {
			endMs := seg.removal.StartMs
			if endMs < cursorMs {
				endMs = cursorMs
			}
			kept = append(kept, cueWithText(cue, text, cursorMs, endMs))
		}
		cursorOffset = seg.spanEndOffset
		cursorMs = seg.removal.EndMs
	}
	tail := trimCueText(string(runes[cursorOffset:]))
	if tail != "" {
		endMs := cue.EndMs
		if cursorMs > endMs {
			cursorMs = endMs
		}
		if endMs > cursorMs {
			kept = append(kept, cueWithText(cue, tail, cursorMs, endMs))
		}
	}
	if len(kept) == 0 {
		return nil, removals
	}
	return kept, removals
}

func cueWithText(cue Cue, text string, startMs, endMs int64) Cue {
	out := cue
	out.Text = text
	out.StartMs = startMs
	out.EndMs = endMs
	if out.EndMs <= out.StartMs {
		out.EndMs = out.StartMs + 1
	}
	return out
}

// MergeSpans merges overlapping/touching rune spans, sorted by start.
func MergeSpans(spans []Span) []Span {
	if len(spans) == 0 {
		return nil
	}
	sorted := append([]Span(nil), spans...)
	sort.Slice(sorted, func(i, j int) bool {
		if sorted[i].Start == sorted[j].Start {
			return sorted[i].End < sorted[j].End
		}
		return sorted[i].Start < sorted[j].Start
	})
	out := []Span{sorted[0]}
	for _, sp := range sorted[1:] {
		last := &out[len(out)-1]
		if sp.Start > last.End {
			out = append(out, sp)
			continue
		}
		if sp.End > last.End {
			last.End = sp.End
		}
	}
	return out
}

// CleanCues removes fillers from cue text, splitting cues when a filler sits
// mid-sentence. It returns the rewritten cue list plus the removed ranges.
// Cleaned cues keep their pre-clean text and original time range so a later
// clean (after changing the word list) can be recomputed from scratch.
func CleanCues(cues []Cue, words []string, paddingMs int64) ([]Cue, []Removal, int) {
	out := make([]Cue, 0, len(cues))
	removals := []Removal{}
	fillerCount := 0
	for _, cue := range cues {
		spans := FindFillerSpans(cue.Text, words)
		if len(spans) == 0 {
			cue.CleanedText = cue.Text
			out = append(out, cue)
			continue
		}
		before := cue
		if cue.Original == "" {
			cue.Original = cue.Text
		}
		if cue.GroupID == "" {
			cue.GroupID = cue.ID
		}
		if cue.OriginalEndMs == 0 {
			cue.OriginalStartMs = cue.StartMs
			cue.OriginalEndMs = cue.EndMs
		}
		pieces, removed := splitCueBySpans(cue, spans, paddingMs, ReasonFiller)
		fillerCount += len(spans)
		if len(pieces) == 0 && len(removed) > 0 {
			removed[0].WholeFillerCue = &before
		}
		removals = append(removals, removed...)
		if len(pieces) == 0 {
			continue
		}
		for i := range pieces {
			pieces[i].GroupID = cue.GroupID
			pieces[i].Original = cue.Original
			pieces[i].OriginalStartMs = cue.OriginalStartMs
			pieces[i].OriginalEndMs = cue.OriginalEndMs
			pieces[i].CleanedText = pieces[i].Text
		}
		// Keep the original ID on the first surviving piece for stable selection.
		pieces[0].ID = cue.ID
		for i := 1; i < len(pieces); i++ {
			pieces[i].ID = cue.ID + "-" + itoa(i+1)
		}
		out = append(out, pieces...)
	}
	return out, removals, fillerCount
}

// RemoveCueText removes a rune range from one cue (manual text-fragment cut),
// returning the surviving cue pieces and the source range that was cut.
func RemoveCueText(cue Cue, startRune, endRune int, paddingMs int64) ([]Cue, []Removal, error) {
	runes := []rune(cue.Text)
	if startRune < 0 || endRune > len(runes) || startRune >= endRune {
		return nil, nil, Errf(CodeInvalid, "删除的文字范围不合法。")
	}
	if cue.Original == "" {
		cue.Original = cue.Text
	}
	pieces, removed := splitCueBySpans(cue, []Span{{Start: startRune, End: endRune}}, paddingMs, ReasonManual)
	if len(pieces) > 0 {
		pieces[0].ID = cue.ID
		for i := 1; i < len(pieces); i++ {
			pieces[i].ID = cue.ID + "-" + itoa(i+1)
		}
	}
	return pieces, removed, nil
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	digits := []byte{}
	for n > 0 {
		digits = append([]byte{byte('0' + n%10)}, digits...)
		n /= 10
	}
	return string(digits)
}
