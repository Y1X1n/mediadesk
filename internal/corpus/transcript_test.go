package corpus

import "testing"

func TestTimedAndParagraphLocators(t *testing.T) {
	for _, tt := range []struct {
		body       string
		start, end int64
		paragraph  int
	}{
		{"WEBVTT\n\n00:03.000 --> 00:05.000\n证据定位第一句\n\n00:05.000 --> 00:06.000\n证据定位第二句", 3000, 5000, 0},
		{"1\r\n00:00:03,000 --> 00:00:05,000\r\n证据定位第一句", 3000, 5000, 0},
		{"来源段落一\n\n证据定位第一句\n", 0, 0, 2},
	} {
		doc, err := ParseTranscript(tt.body)
		if err != nil {
			t.Fatal(err)
		}
		q := "证据定位第一句"
		a := doc.Locate(q)
		if a.Match != q || a.Count != 1 || doc.Paragraph(q) != tt.paragraph {
			t.Fatalf("wrong position: %+v", a)
		}
		if tt.start != 0 && (a.StartMS == nil || a.EndMS == nil || *a.StartMS != tt.start || *a.EndMS != tt.end) {
			t.Fatalf("wrong time: %+v", a)
		}
		if tt.start == 0 && (a.StartMS != nil || a.EndMS != nil) {
			t.Fatalf("unexpected time: %+v", a)
		}
	}
}

func TestOverlappingExcerptCannotBeTimedAsUnique(t *testing.T) {
	doc, err := ParseTranscript("WEBVTT\n\n00:03.000 --> 00:05.000\n甲乙甲乙甲乙甲乙")
	if err != nil {
		t.Fatal(err)
	}
	a := doc.Locate("甲乙甲乙甲乙")
	if a.Count != 2 || a.StartMS != nil || a.EndMS != nil {
		t.Fatalf("ambiguous excerpt got a position: %+v", a)
	}
}

func TestPlatformBoundariesAndCanonicalKey(t *testing.T) {
	for link, platform := range map[string]string{
		"https://channels.weixin.qq.com/a": Channels, "https://v.douyin.com/a": Douyin, "https://www.tiktok.com/a": TikTok, "https://twitter.com/a": X,
		"https://x.com.example.test/a": "", "https://weixin.qq.com/home": "", "https://www.youtube.com/a": "",
	} {
		if found := PlatformOf(link); found != platform {
			t.Errorf("%s: got %s, want %s", link, found, platform)
		}
	}
	if Key("https://twitter.com/u/status/1/?s=8&utm_medium=a") != Key("https://x.com/u/status/1") {
		t.Fatal("same post got multiple keys")
	}
	if Key("https://weixin.qq.com/sph/clip?t=a") == Key("https://weixin.qq.com/sph/clip?t=b") {
		t.Fatal("discarded required share token")
	}
}
