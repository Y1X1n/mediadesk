// Package playbook owns the periodic layer of the director workflow: the
// product fact register, how a fact change ripples into creative ideas, and
// the scoring gate that decides which ideas are worth testing first. It is a
// pure domain package: no SQL, HTTP, files or model SDKs.
package playbook

import (
	"strings"
	"unicode/utf8"
)

// Fact provenance. A model never upgrades a fact; only the user can mark a
// fact confirmed or tested, and "provided" is never silently promoted.
const (
	StatusConfirmed = "confirmed"
	StatusProvided  = "provided"
	StatusSupplier  = "supplier"
	StatusExternal  = "external"
	StatusTested    = "tested"
	StatusAssumed   = "assumed"
	StatusUnknown   = "unknown"
)

var statusOrder = []string{StatusConfirmed, StatusTested, StatusProvided, StatusSupplier, StatusExternal, StatusAssumed, StatusUnknown}

func Statuses() []string { return append([]string(nil), statusOrder...) }

func ValidStatus(s string) bool {
	for _, v := range statusOrder {
		if v == s {
			return true
		}
	}
	return false
}

// Reliable reports whether a fact may support a selling point without an
// explicit "待确认" note.
func Reliable(status string) bool {
	switch status {
	case StatusConfirmed, StatusTested, StatusSupplier, StatusExternal, StatusProvided:
		return true
	}
	return false
}

// Impact levels of a fact change. Higher numbers are smaller changes so that
// "0" can mean "recorded, no substantive effect".
const (
	ImpactNone      = 0
	ImpactMajor     = 1 // positioning, audience, matrix, hooks and scripts all re-checked
	ImpactImportant = 2 // market strategy, purchase reasons and conversion copy
	ImpactLocal     = 3 // only ideas that rely on this fact
)

type FieldDef struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Level int    `json:"level"`
	Hint  string `json:"hint"`
}

var standardFields = []FieldDef{
	{"size", "尺寸 / 规格", ImpactMajor, "如 直径 40cm、净含量 500ml"},
	{"function", "核心功能", ImpactMajor, "产品客观能做什么"},
	{"structure", "结构 / 外观", ImpactMajor, "挂环、可站立、折叠等可见结构"},
	{"usage", "使用方式与限制", ImpactMajor, "怎么用、哪些场景不能用"},
	{"package", "包装数量", ImpactMajor, "单个装 / 套装，防止拍成多件"},
	{"included", "包装内配件", ImpactMajor, "随商品附带的东西"},
	{"excluded", "不包含的配件", ImpactMajor, "画面出现时必须提示不含"},
	{"power", "供电 / 充气方式", ImpactMajor, "电池、充电、手动、电动泵"},
	{"claims", "需证据支持的性能声明", ImpactMajor, "防水、承重、寿命、功效等"},
	{"material", "材质", ImpactImportant, "材质名称与来源"},
	{"price", "价格", ImpactImportant, "区分挂牌价、促销价、成交价"},
	{"market", "目标市场 / 平台", ImpactImportant, "国家、平台、语言"},
	{"variant", "款式 / 颜色 / SKU", ImpactImportant, "画面 SKU 必须与售卖 SKU 一致"},
	{"logistics", "物流与库存", ImpactImportant, "时效、库存对购买决策的影响"},
	{"safety", "安全事项", ImpactImportant, "儿童、宠物、食品接触等"},
	{"selling", "可宣传卖点", ImpactLocal, "相对同类值得强调的特征"},
	{"notes", "其他说明", ImpactLocal, ""},
}

func StandardFields() []FieldDef { return append([]FieldDef(nil), standardFields...) }

func FieldOf(key string) (FieldDef, bool) {
	for _, f := range standardFields {
		if f.Key == key {
			return f, true
		}
	}
	if label, ok := customLabel(key); ok {
		return FieldDef{Key: key, Label: label, Level: ImpactLocal}, true
	}
	return FieldDef{}, false
}

// Custom fields are written as "custom:<label>" so labels stay readable in
// change history without another table.
func customLabel(key string) (string, bool) {
	label, ok := strings.CutPrefix(key, "custom:")
	label = strings.TrimSpace(label)
	n := utf8.RuneCountInString(label)
	return label, ok && n > 0 && n <= 20
}

type Fact struct {
	Field  string `json:"field"`
	Value  string `json:"value"`
	Status string `json:"status"`
	Source string `json:"source"`
}

// NormalizeFact trims input and enforces the value/status pairing: an empty
// value is always unknown, and an unknown fact keeps no value.
func NormalizeFact(f Fact) (Fact, string) {
	f.Field = strings.TrimSpace(f.Field)
	f.Value = strings.TrimSpace(f.Value)
	f.Status = strings.TrimSpace(f.Status)
	f.Source = strings.TrimSpace(f.Source)
	if _, ok := FieldOf(f.Field); !ok {
		return f, "不认识的事实字段。"
	}
	if !ValidStatus(f.Status) {
		return f, "事实状态不在允许范围内。"
	}
	if utf8.RuneCountInString(f.Value) > 400 || utf8.RuneCountInString(f.Source) > 200 {
		return f, "事实内容过长，请拆成更具体的条目。"
	}
	if f.Value == "" {
		f.Status = StatusUnknown
	}
	if f.Status == StatusUnknown {
		f.Value = ""
	}
	return f, ""
}

// ClassifyChange decides how far a fact change must ripple. Adding a fact
// counts as a change: "可独立站立" opens new scenes just like a corrected size.
func ClassifyChange(before, after Fact) int {
	def, _ := FieldOf(after.Field)
	if before.Value == after.Value && before.Status == after.Status {
		return ImpactNone
	}
	if before.Value == after.Value {
		// Same text, different provenance: a downgrade to unknown on a major
		// field invalidates claims built on it; other status moves are local.
		if after.Status == StatusUnknown && def.Level == ImpactMajor {
			return ImpactMajor
		}
		return ImpactLocal
	}
	return def.Level
}

func ImpactLabel(level int) string {
	switch level {
	case ImpactMajor:
		return "一级重大变化"
	case ImpactImportant:
		return "二级重要变化"
	case ImpactLocal:
		return "三级局部变化"
	}
	return "无实质影响"
}

func ImpactAction(level int) string {
	switch level {
	case ImpactMajor:
		return "重新审核定位、人群、购买动机、卖点排序、矩阵、钩子、价值证明和脚本"
	case ImpactImportant:
		return "重新评估市场策略、购买理由、商品表达和转化信息"
	case ImpactLocal:
		return "只修改依赖这条事实的创意和脚本"
	}
	return "记录即可，不必重做分析"
}
