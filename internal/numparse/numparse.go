// Package numparse holds the shared Chinese-magnitude number parsing used
// across collectors and the API layer. Four entry points are kept:
// Compact (extract-first-number, rounding) for messy page text, Strict
// (whole-string suffix, truncating) for trusted CSV cells, Truncate
// (suffix-then-Sscan tolerance, truncating) for legacy collector cells,
// and LeadingToken (leading numeric token with trailing unit) for
// follower-stat strings scraped from page text.
package numparse

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

var multipliers = map[string]int64{
	"万": 10_000, "w": 10_000, "W": 10_000, "亿": 100_000_000, "千": 1_000, "k": 1_000, "K": 1_000,
}

// Compact parses "1.2万", "3.4w", "10万+", "1,234" style values from any
// input (numbers pass through rounded); unparseable inputs return nil.
func Compact(input any) *int64 {
	switch v := input.(type) {
	case float64:
		n := int64(v + 0.5)
		if v < 0 {
			n = int64(v - 0.5)
		}
		return &n
	case int64:
		return &v
	case int:
		n := int64(v)
		return &n
	case string:
		text := strings.TrimSpace(v)
		text = strings.ReplaceAll(text, ",", "")
		text = regexp.MustCompile(`\s+`).ReplaceAllString(text, "")
		if text == "" || regexp.MustCompile(`^[—\-–]+$`).MatchString(text) {
			return nil
		}
		m := regexp.MustCompile(`([\d.]+)\s*([万亿wW千kK]?)`).FindStringSubmatch(text)
		if m == nil {
			return nil
		}
		value, err := strconv.ParseFloat(m[1], 64)
		if err != nil {
			return nil
		}
		multiplier := multipliers[m[2]]
		if multiplier == 0 {
			multiplier = 1
		}
		n := int64(value*float64(multiplier) + 0.5)
		return &n
	}
	return nil
}

// Strict parses a whole-cell numeric string with an optional magnitude
// suffix (万/亿/w/W/k/K/m/M), truncating toward zero. Anything else fails.
func Strict(raw string) *int64 {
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

// LabelNumber extracts the number attached to a label in either order
// ("粉丝 12.3万" or "1.2万播放"), using Compact semantics.
func LabelNumber(text, label string) *int64 {
	before := regexp.MustCompile(regexp.QuoteMeta(label) + `[:：]?\s*([\d.,]+\s*[万亿wW千kK]?)`).FindStringSubmatch(text)
	if before != nil {
		return Compact(before[1])
	}
	after := regexp.MustCompile(`([\d.,]+\s*[万亿wW千kK]?)\s*` + regexp.QuoteMeta(label)).FindStringSubmatch(text)
	if after == nil {
		return nil
	}
	return Compact(after[1])
}

// Truncate parses a messy metric cell tolerantly: suffix magnitude is
// stripped when present, then the leading float is scanned and the result
// truncates toward zero (collectors' original countMetric semantics).
// Note: includes the 亿 multiplier fix (the original suffix switch checked
// 万 first and mis-scaled 亿 values by 10000x).
func Truncate(input any) *int64 {
	if input == nil {
		return nil
	}
	if s, ok := input.(string); !ok {
		if f, ok := input.(float64); ok {
			v := int64(f)
			return &v
		}
		return nil
	} else {
		s = strings.TrimSpace(strings.ReplaceAll(s, ",", ""))
		mult := int64(1)
		switch {
		case strings.HasSuffix(s, "亿"), strings.HasSuffix(s, "億"):
			mult = 100000000
			s = strings.TrimSuffix(strings.TrimSuffix(s, "亿"), "億")
		case strings.HasSuffix(s, "万"):
			mult = 10000
			s = strings.TrimSuffix(s, "万")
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
		var f float64
		if _, err := fmt.Sscan(s, &f); err != nil {
			return nil
		}
		v := int64(f * float64(mult))
		return &v
	}
}

// LeadingToken parses a leading numeric token with an optional magnitude
// unit from the start of text ("1.2万播放" -> 12000), truncating.
func LeadingToken(text string) *int64 {
	cleaned := strings.ReplaceAll(text, ",", "")
	end := 0
	for end < len(cleaned) {
		c := cleaned[end]
		if (c >= '0' && c <= '9') || c == '.' {
			end++
			continue
		}
		break
	}
	if end == 0 {
		return nil
	}
	numPart := cleaned[:end]
	rest := strings.TrimSpace(cleaned[end:])
	mult := int64(1)
	unit := ""
	if len(rest) > 0 {
		r := []rune(rest)
		unit = string(r[0])
	}
	switch strings.ToLower(unit) {
	case "万", "億", "亿", "w":
		mult = 10000
		if unit == "億" || unit == "亿" {
			mult = 100000000
		}
	case "k":
		mult = 1000
	case "m":
		mult = 1000000
	}
	var f float64
	if _, err := fmt.Sscan(numPart, &f); err != nil {
		return nil
	}
	v := int64(f * float64(mult))
	return &v
}
