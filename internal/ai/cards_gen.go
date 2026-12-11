package ai

import (
	"context"
	"fmt"
)

// GenerateSlidesForText asks the chat model to split source text into a fixed
// number of card slides (cover + steps + summary) and normalizes the result.
func (s *Service) GenerateSlidesForText(ctx context.Context, sourceText string, count int) ([]map[string]any, error) {
	if count != 4 && count != 6 && count != 8 {
		count = 4
	}
	obj, _, err := s.CompleteJSON(ctx, "chat",
		fmt.Sprintf("你是小绿书图文卡片编导。把源稿拆成 %d 张 3:4 知识卡片：第 1 张固定 kind='cover'（主标题≤18字，副标题点明收益）；中间卡为 step 或 list（每卡正文≤120字，3-4 条精炼短要点，避免溢出 540×720 画布）；最后 1 张固定 kind='summary'（行动清单+互动收尾）。只输出 JSON：{\"slides\":[{\"kind\":\"cover\",\"kicker\":\"\",\"heading\":\"\",\"body\":\"\",\"bullets\":[\"\"],\"highlightBox\":\"\",\"footnote\":\"\"}]}，slides 数量必须正好 %d。", count, count),
		"源稿：\n"+truncateRunes(sourceText, 6000), 4000)
	if err != nil {
		return nil, err
	}
	rawSlides, _ := obj["slides"].([]any)
	if len(rawSlides) != count {
		return nil, fmt.Errorf("AI 返回了 %d 张卡，预期 %d 张，请重试", len(rawSlides), count)
	}
	slides := []map[string]any{}
	for i, raw := range rawSlides {
		m, _ := raw.(map[string]any)
		if m == nil {
			continue
		}
		kind, _ := m["kind"].(string)
		if i == 0 {
			kind = "cover"
		} else if i == len(rawSlides)-1 {
			kind = "summary"
		}
		if kind == "" {
			kind = "step"
		}
		slides = append(slides, map[string]any{
			"index": i + 1, "kind": kind,
			"kicker": strFieldAny(m, "kicker"), "heading": strFieldAny(m, "heading"),
			"body": strFieldAny(m, "body"), "bullets": strSliceAny(m, "bullets"),
			"highlightBox": strFieldAny(m, "highlightBox"), "footnote": strFieldAny(m, "footnote"),
		})
	}
	if len(slides) != count {
		return nil, fmt.Errorf("AI 返回的卡片结构不符合约定，请重试")
	}
	return slides, nil
}
