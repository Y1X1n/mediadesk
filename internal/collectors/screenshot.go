package collectors

import (
	"context"
	"encoding/base64"
	"fmt"
	"net"
	"os"
)

// CardRenderer owns its Chrome process. Render into an isolated blank tab
// rather than a shared file://page.html, including for simultaneous exports.
type CardRenderer struct {
	driver  *ChromeCdpDriver
	profile string
	frame   string
}

func (s *Service) NewCardRenderer(ctx context.Context) (*CardRenderer, error) {
	if err := os.MkdirAll(s.UserData, 0700); err != nil {
		return nil, err
	}
	profile, err := os.MkdirTemp(s.UserData, "cards-render-")
	if err != nil {
		return nil, err
	}
	socket, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		_ = os.Remove(profile)
		return nil, err
	}
	port := socket.Addr().(*net.TCPAddr).Port
	_ = socket.Close()
	driver := NewChromeCdpDriver(ChromeCdpOptions{ProfileDir: profile, Port: port, Headless: true})
	renderer := &CardRenderer{driver: driver, profile: profile}
	if err := driver.OpenTarget(ctx, "about:blank"); err != nil {
		renderer.Close()
		return nil, err
	}
	if !driver.WasLaunchedByUs() {
		renderer.Close()
		return nil, fmt.Errorf("贴图渲染端口已被占用，请重试")
	}
	tree, err := driver.Call(ctx, "Page.getFrameTree", map[string]any{})
	if err != nil {
		renderer.Close()
		return nil, err
	}
	frameTree, _ := tree["frameTree"].(map[string]any)
	frame, _ := frameTree["frame"].(map[string]any)
	renderer.frame, _ = frame["id"].(string)
	if renderer.frame == "" {
		renderer.Close()
		return nil, fmt.Errorf("无法准备渲染页面")
	}
	return renderer, nil
}

func (r *CardRenderer) Close() {
	if r.driver.WasLaunchedByUs() {
		_ = r.driver.CloseBrowser(context.Background())
	} else {
		r.driver.TerminateSync()
	}
	_ = os.RemoveAll(r.profile)
}

func (r *CardRenderer) Capture(ctx context.Context, html string, width, height int, scale float64) ([]byte, error) {
	if _, err := r.driver.Call(ctx, "Emulation.setDeviceMetricsOverride", map[string]any{
		"width": width, "height": height, "deviceScaleFactor": scale, "mobile": false,
	}); err != nil {
		return nil, err
	}
	if _, err := r.driver.Call(ctx, "Page.setDocumentContent", map[string]any{"frameId": r.frame, "html": html}); err != nil {
		return nil, err
	}
	// Do not export blank, half-loaded, or silently clipped pages.
	var status string
	err := r.driver.Evaluate(ctx, `(async()=>{
  await document.fonts.ready;
  try { await Promise.all([...document.images].map(i=>i.decode())) } catch { return '图片未能载入' }
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const page=document.body?.firstElementChild;
  if (!page) return '页面未能载入';
  if (page.classList.contains('card') && (page.scrollHeight>page.clientHeight || page.scrollWidth>page.clientWidth))
   return '内容超出画布，请精简文字或分到下一张';
  return 'ready'
 })()`, &status)
	if err != nil {
		return nil, err
	}
	if status != "ready" {
		return nil, fmt.Errorf("%s", status)
	}
	result, err := r.driver.Call(ctx, "Page.captureScreenshot", map[string]any{"format": "png", "captureBeyondViewport": false})
	if err != nil {
		return nil, err
	}
	data, _ := result["data"].(string)
	if data == "" {
		return nil, fmt.Errorf("截图未返回数据")
	}
	return base64.StdEncoding.DecodeString(data)
}

// ScreenshotHTML and ScreenshotHTMLScaled retain the single-page entry points.
func (s *Service) ScreenshotHTML(ctx context.Context, html string, width, height int) ([]byte, error) {
	return s.ScreenshotHTMLScaled(ctx, html, width, height, 1)
}
func (s *Service) ScreenshotHTMLScaled(ctx context.Context, html string, width, height int, scale float64) ([]byte, error) {
	r, err := s.NewCardRenderer(ctx)
	if err != nil {
		return nil, err
	}
	defer r.Close()
	return r.Capture(ctx, html, width, height, scale)
}
