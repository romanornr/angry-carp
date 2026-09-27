# Build once, run the CLI repeatedly

Reviewed 2026-09-27. Scope: how established TypeScript CLIs start their built code, and whether Angry Carp needs to compile before each analysis.

## Source findings

Snyk's executable contains a Node shebang and one `require('../dist/cli/index.js')`. It loads the previously built CLI without invoking a compiler or checking source timestamps. The package includes `dist` in its published files. Its build, watch and source-development commands are separate scripts. Sources: [executable](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/bin/snyk#L1-L2), [package files and executable](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/package.json#L5-L22), [build and development scripts](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/package.json#L30-L49).

TypeScript 5.9.3 uses the same startup pattern. `bin/tsc` loads `../lib/tsc.js`. The package ships `bin` and `lib`, while `build:compiler` is a separate development command. Running the compiler compiles the user's project; this launcher does not rebuild TypeScript itself. Sources: [executable](https://github.com/microsoft/TypeScript/blob/c63de15a992d37f0d6cec03ac7631872838602cb/bin/tsc#L1-L2), [package contents](https://github.com/microsoft/TypeScript/blob/c63de15a992d37f0d6cec03ac7631872838602cb/package.json#L22-L40), [build scripts](https://github.com/microsoft/TypeScript/blob/c63de15a992d37f0d6cec03ac7631872838602cb/package.json#L90-L103).

Both launchers have a single linear path into built JavaScript. Neither launcher implements a build cache, a stale-output check, a retry loop, or a build lock. Neither catches a missing entry module to rebuild it. This keeps compilation out of command startup, but means developers must rebuild after editing source.

## Copy or adapt

Borrow the separation of build and execution. A TypeScript translation is unnecessary: the useful change is deleting `npm run build &&` from Angry Carp's operational package scripts. Angry Carp already has a compiled entry point, so another launcher would add no behavior.

Do not copy Snyk's webpack setup or TypeScript's build task system. Those build their respective projects and would not fix this startup problem better than the existing `npm run build` command.

Both inspected projects declare Apache-2.0 licenses. This recommendation copies no implementation body and introduces no vendored source. Sources: [Snyk license declaration](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/package.json#L61-L62), [TypeScript license declaration](https://github.com/microsoft/TypeScript/blob/c63de15a992d37f0d6cec03ac7631872838602cb/package.json#L1-L6).

## Application to Angry Carp

Keep the existing build and installation preparation steps. Run analysis, link extraction and report commands against their built entry point. Document that source edits need an explicit rebuild. Tests and validation may still build first to check current source.

A missing build should remain a failure, with setup instructions explaining how to build. Adding automatic compilation would restore the behavior being removed. A freshness cache would introduce file scanning, invalidation and coordination that these launchers do not need.

Verify the change by running an operational command twice and checking that neither run invokes the build script or changes generated-file timestamps. Also check that arguments still reach the CLI and its exit status is preserved.
