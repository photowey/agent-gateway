.DEFAULT_GOAL := help

NPM ?= npm
REGISTRY ?= https://registry.npmjs.org/
TAG ?=

npm_publish_flags = --registry "$(REGISTRY)" $(if $(strip $(TAG)),--tag "$(strip $(TAG))")

define help_text
Agent Gateway
  make help              Show this help

Development
  make install           Install dependencies from package-lock.json
  make build             Build the CLI, server, and web assets
  make start             Build and run the gateway in the foreground
  make dev               Build and run the gateway with Node watch mode

Verification
  make check             Check TypeScript types
  make test              Run the test suite
  make verify            Run type checks, then tests

npm releases
  make version           Show the version in package.json
  make pack              Build and create an npm tarball
  make pack-dry-run      Show which files npm would pack
  make publish-dry-run   Preview npm publication
  make release-check     Verify the project, then preview publication
  make publish           Publish to npm

Options
  NPM=npm                npm executable
  REGISTRY=URL           Publish registry (default: https://registry.npmjs.org/)
  TAG=next               Override the npm tag for publish targets
endef

.PHONY: help install build start dev check test verify version pack pack-dry-run publish-dry-run release-check publish

help:
	$(info $(help_text))
	@echo Usage: make TARGET

install:
	$(NPM) ci

build:
	$(NPM) run build

start: build
	$(NPM) start

dev: build
	$(NPM) run dev

check:
	$(NPM) run check

test:
	$(NPM) test

verify:
	$(MAKE) --no-print-directory check
	$(MAKE) --no-print-directory test

version:
	$(NPM) pkg get version

pack:
	$(NPM) pack

pack-dry-run:
	$(NPM) pack --dry-run

publish-dry-run:
	$(NPM) publish --dry-run $(npm_publish_flags)

release-check: verify
	$(MAKE) --no-print-directory publish-dry-run

publish:
	$(NPM) publish $(npm_publish_flags)
