package director

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

// DiscoveryTerms yields bounded query fragments, not a verdict about a source.
func DiscoveryTerms(goal string) []string {
	groups := strings.FieldsFunc(strings.ToLower(goal), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) })
	terms := []string{}
	used := map[string]bool{"为什么": true, "是什么": true, "怎么做": true, "一条内": true}
	add := func(term string) {
		if !used[term] {
			terms = append(terms, term)
			used[term] = true
		}
	}
	for _, group := range groups {
		rs := []rune(group)
		hasHan := false
		for _, r := range rs {
			if unicode.Is(unicode.Han, r) {
				hasHan = true
				break
			}
		}
		if hasHan && len(rs) >= 3 {
			for i := 0; i+3 <= len(rs); i++ {
				add(string(rs[i : i+3]))
			}
		} else if utf8.RuneCountInString(group) >= 2 && len(group) <= 60 {
			add(group)
		}
	}
	if len(terms) <= 8 {
		return terms
	}
	result := make([]string, 8)
	for i := range result {
		result[i] = terms[i*(len(terms)-1)/(len(result)-1)]
	}
	return result
}
