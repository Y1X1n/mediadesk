.PHONY: editorial-package editorial-build check frontend frontend-test go-check build test package check-architecture release-check director-build verify-director

BINARY ?= mediadesk-go

check: frontend
	$(MAKE) frontend-test go-check

frontend:
	cd frontend && pnpm install --frozen-lockfile
	cd frontend && ./node_modules/.bin/tsc --noEmit -p tsconfig.json && ./node_modules/.bin/vite build

frontend-test:
	cd frontend && node --test tests/*.test.mjs

ifneq ($(wildcard build/runtime-tools/ffmpeg),)
go-check: export MEDIADESK_FFMPEG ?= $(CURDIR)/build/runtime-tools/ffmpeg
go-check: export MEDIADESK_FFPROBE ?= $(CURDIR)/build/runtime-tools/ffprobe
endif

go-check:
	go vet ./...
	go test ./...

build: frontend
	go build -buildvcs=false -trimpath -ldflags="-s -w" -o "$(BINARY)" .

test:
	go test ./...

package: distribution

check-architecture:
	go test ./internal/archcheck -count=1

editorial-package: editorial-build
	./scripts/package-editorial.sh

editorial-build: frontend
	mkdir -p build/director
	go build -buildvcs=false -trimpath -ldflags="-s -w" -o build/director/mediadesk-editorial .

director-build: frontend
	mkdir -p build/director
	go build -buildvcs=false -trimpath -ldflags="-s -w" -o build/director/candidate .

verify-director: director-build
	node frontend/tests/directorFullFlow.browser.cjs build/director/candidate
	node frontend/tests/directorWriting.browser.cjs build/director/candidate
	node frontend/tests/directorJourney.browser.cjs build/director/candidate
	node frontend/tests/oneEditorJourney.browser.cjs build/director/candidate
	node frontend/tests/editorialJourney.browser.cjs build/director/candidate
	node frontend/tests/hotspotDigest.browser.cjs build/director/candidate
	node frontend/tests/douyinTools.browser.cjs build/director/candidate
	node frontend/tests/myAccounts.browser.cjs build/director/candidate
	node frontend/tests/researchDesk.browser.cjs build/director/candidate
	node frontend/tests/autoRun.browser.cjs build/director/candidate
	node frontend/tests/navigationDesk.browser.cjs build/director/candidate
	node frontend/tests/editorialDesk.browser.cjs build/director/candidate
	node frontend/tests/manualDesk.browser.cjs build/director/candidate

release-check: check-architecture check verify-director
	python3 -B scripts/test_distribution.py
	node frontend/tests/director/search.cjs build/director/candidate

.PHONY: distribution
distribution:
	python3 scripts/distribute.py
