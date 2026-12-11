package api

import (
	"encoding/csv"
	"strings"
	"unicode/utf16"

	"mediadesk-go/internal/numparse"
)

// parseCSVText parses CSV text with a header row. Headers are normalized by
// lowercasing and removing spaces/underscores/dashes so Chinese and English
// aliases can share one mapping table.
func parseCSVText(text string) (headers []string, rows [][]string, err error) {
	reader := csv.NewReader(strings.NewReader(text))
	reader.FieldsPerRecord = -1
	reader.TrimLeadingSpace = true
	records, err := reader.ReadAll()
	if err != nil {
		return nil, nil, err
	}
	if len(records) == 0 {
		return []string{}, nil, nil
	}
	for _, h := range records[0] {
		headers = append(headers, normalizeHeader(h))
	}
	return headers, records[1:], nil
}

func normalizeHeader(h string) string {
	h = strings.TrimSpace(strings.TrimPrefix(h, "\ufeff"))
	h = strings.ToLower(h)
	replacer := strings.NewReplacer(" ", "", "_", "", "-", "")
	return replacer.Replace(h)
}

func headerIndex(headers []string, aliases ...string) int {
	want := map[string]bool{}
	for _, a := range aliases {
		want[normalizeHeader(a)] = true
	}
	for i, h := range headers {
		if want[h] {
			return i
		}
	}
	return -1
}

func cell(row []string, idx int) string {
	if idx < 0 || idx >= len(row) {
		return ""
	}
	return strings.TrimSpace(row[idx])
}

// parseMetricValue parses plain integers and common Chinese magnitude
// suffixes (strict whole-cell semantics via numparse.Strict).
func parseMetricValue(raw string) *int64 {
	return numparse.Strict(raw)
}

func strPtrValue(s *string) any {
	if s == nil {
		return nil
	}
	return *s
}

// jsCharCount returns the UTF-16 length, matching JavaScript's String.length.
func jsCharCount(s string) int {
	return len(utf16.Encode([]rune(s)))
}

func sanitizeSegment(value, fallback string) string {
	var b strings.Builder
	lastDash := false
	for _, r := range value {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r > 127:
			b.WriteRune(r)
			lastDash = false
		default:
			if !lastDash && b.Len() > 0 {
				b.WriteByte('-')
				lastDash = true
			}
		}
	}
	cleaned := strings.Trim(b.String(), "-.")
	runes := []rune(cleaned)
	if len(runes) > 48 {
		cleaned = string(runes[:48])
	}
	if cleaned == "" {
		return fallback
	}
	return cleaned
}
