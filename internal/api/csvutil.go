package api

import (
	"database/sql"
	"encoding/csv"
	"strconv"
	"strings"
	"unicode/utf16"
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

// parseMetricValue parses plain integers and common Chinese magnitude suffixes.
func parseMetricValue(raw string) *int64 {
	s := strings.TrimSpace(strings.ReplaceAll(raw, ",", ""))
	if s == "" {
		return nil
	}
	mult := int64(1)
	switch {
	case strings.HasSuffix(s, "万"):
		mult = 10000
		s = strings.TrimSuffix(s, "万")
	case strings.HasSuffix(s, "亿"):
		mult = 100000000
		s = strings.TrimSuffix(s, "亿")
	case strings.HasSuffix(s, "w"), strings.HasSuffix(s, "W"):
		mult = 10000
		s = s[:len(s)-1]
	case strings.HasSuffix(s, "k"), strings.HasSuffix(s, "K"):
		mult = 1000
		s = s[:len(s)-1]
	case strings.HasSuffix(s, "m"), strings.HasSuffix(s, "M"):
		mult = 1000000
		s = s[:len(s)-1]
	}
	f, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return nil
	}
	v := int64(f * float64(mult))
	return &v
}

func strPtrValue(s *string) any {
	if s == nil {
		return nil
	}
	return *s
}

func sqlNullString(s *string) sql.NullString {
	if s == nil {
		return sql.NullString{}
	}
	return sql.NullString{String: *s, Valid: true}
}

func sqlNullInt(v *int64) sql.NullInt64 {
	if v == nil {
		return sql.NullInt64{}
	}
	return sql.NullInt64{Int64: *v, Valid: true}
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
