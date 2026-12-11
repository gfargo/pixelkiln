# [0.153.0](https://github.com/gfargo/pixelkiln/compare/v0.152.6...v0.153.0) (2026-12-11)


### Bug Fixes

* **http:** keep the per-attempt timeout when the caller brings a signal ([5738ba5](https://github.com/gfargo/pixelkiln/commit/5738ba5af8c866e4d01c2b62eee9f8cd9c6f403b))


### Features

* **providers:** build providers from options and cancel calls with a signal ([05e4650](https://github.com/gfargo/pixelkiln/commit/05e46503240e5b4103b442cdb4138cd69a5624f4))

## [0.152.6](https://github.com/gfargo/pixelkiln/compare/v0.152.5...v0.152.6) (2026-12-11)


### Bug Fixes

* **http:** cap downloads while streaming and bound retry waits ([6af9661](https://github.com/gfargo/pixelkiln/commit/6af96614cda25360aa240fe233cb0dae299955c6))
* **jpeg:** limit decoded size and stop at the end of scan data ([cd3d236](https://github.com/gfargo/pixelkiln/commit/cd3d23629550edf8cc89eee7bed8c03ab9d27db1))
* **zip:** bound inflation of export archives and verify CRC-32 ([f5d0d02](https://github.com/gfargo/pixelkiln/commit/f5d0d021aee75347abe7c69a876e8a5bb6121ee7))

## [0.152.5](https://github.com/gfargo/pixelkiln/compare/v0.152.4...v0.152.5) (2026-12-11)


### Bug Fixes

* **artifacts:** accept parallax companion manifests on re-export ([bbaedca](https://github.com/gfargo/pixelkiln/commit/bbaedcac1b0c1eaddedb51df6d78325c133844d4))
* **cli:** refuse repeated single-value flags and loose numbers ([8ae190a](https://github.com/gfargo/pixelkiln/commit/8ae190a1488037fca952515b2a25552d63cb624f))
* **gallery:** keep manifest edits inside the project ([ccee444](https://github.com/gfargo/pixelkiln/commit/ccee4448cf58ab590b344f9093033a6a59b7c3b9))
* **gallery:** stop concurrent manifest edits from losing a write ([8b03773](https://github.com/gfargo/pixelkiln/commit/8b0377350951ed1fdf5930583f108837eda4c921))
* **providers:** keep ids inside one URL path segment ([832a83a](https://github.com/gfargo/pixelkiln/commit/832a83aef4262af2e75af80a58ae6b252795d698))
* **submit:** fail one unsendable item instead of aborting the batch ([50713a1](https://github.com/gfargo/pixelkiln/commit/50713a1ccea11991ae071e94f21ef11295950a6a))

## [0.152.4](https://github.com/gfargo/pixelkiln/compare/v0.152.3...v0.152.4) (2026-12-11)


### Bug Fixes

* **artifacts:** recover interrupted bundles when the member set changes ([b1a674a](https://github.com/gfargo/pixelkiln/commit/b1a674a910d5133922d0ff4cee4e1ff6e8f1a3ab))
* **fetch:** finish a write interrupted between the lock save and the rename ([4cb9eb1](https://github.com/gfargo/pixelkiln/commit/4cb9eb1dfa3ecfc2562cd03ff6fb89e13bfb8363))
* **lock:** let only one waiter break a stale lockfile lock ([3db3ecb](https://github.com/gfargo/pixelkiln/commit/3db3ecb83759242f057daa966ff3938cf86af8ea))
* **manifest:** claim set member files and compare output paths case-insensitively ([9cb60f4](https://github.com/gfargo/pixelkiln/commit/9cb60f411eb99217c964575aa094810338df8543))

## [0.152.3](https://github.com/gfargo/pixelkiln/compare/v0.152.2...v0.152.3) (2026-12-11)


### Bug Fixes

* **gen:** let a later wave run without work for every budgeted provider ([8f42f83](https://github.com/gfargo/pixelkiln/commit/8f42f8310bed0ca624e2f677d65d5712b0301801))
* **hash:** hash provider options with their keys sorted ([10526fa](https://github.com/gfargo/pixelkiln/commit/10526fa93b76b05ea4a7f9f2a5cad1760e412405))
* **http:** never resend a paid request after it may have been accepted ([822ea51](https://github.com/gfargo/pixelkiln/commit/822ea516ca557bc49b9815455bd5919ecb70964c))
* **salvage:** claim retired generations and re-check claims before purge ([81ecdbb](https://github.com/gfargo/pixelkiln/commit/81ecdbb10ad7f477f2ea03e132b679a3b09164c0))

## [0.152.2](https://github.com/gfargo/pixelkiln/compare/v0.152.1...v0.152.2) (2026-12-11)


### Bug Fixes

* **gallery:** answer status and editor file errors instead of rejecting the listener ([8ff21be](https://github.com/gfargo/pixelkiln/commit/8ff21bef80875bdc31905b6b14818bf8232c7d34))
* pin local servers to their loopback host and require a session on review writes ([b4b005c](https://github.com/gfargo/pixelkiln/commit/b4b005c0674f16c296adbe8b0181a07283845eb2))

## [0.152.1](https://github.com/gfargo/pixelkiln/compare/v0.152.0...v0.152.1) (2026-12-11)


### Bug Fixes

* **package:** leave the research notes out of the npm package ([341a67b](https://github.com/gfargo/pixelkiln/commit/341a67b2dad3247e4579776607be6c63c1da5a38))


### Performance Improvements

* **build:** share the library between the CLI and the ESM entry, drop source maps ([7733341](https://github.com/gfargo/pixelkiln/commit/773334156c7887574140a30519b943115436c87f))
* **build:** ship the type declarations once ([8b463d7](https://github.com/gfargo/pixelkiln/commit/8b463d7bd3d2319588d43fbf522e5c0ebbe921dc))

# [0.152.0](https://github.com/gfargo/pixelkiln/compare/v0.151.0...v0.152.0) (2026-12-05)


### Bug Fixes

* **pixellab:** bill the whole paperdoll, order loops after canvas growth ([ab85140](https://github.com/gfargo/pixelkiln/commit/ab85140c76171aed66744eba284471d4c9295ca8))
* **pixellab:** record only the paperdoll state's bill ([8fb7120](https://github.com/gfargo/pixelkiln/commit/8fb712000a479566bd49ae955c32b7ee40768877))


### Features

* **gallery:** create paperdoll bases and equipment from the editor ([7abc8b8](https://github.com/gfargo/pixelkiln/commit/7abc8b887d2795d936c01ef93259801c8c049653))
* **pixellab:** wrap character equipment and paperdoll bases ([45bb1d0](https://github.com/gfargo/pixelkiln/commit/45bb1d0178cf82483cdaa844570cd88d6db61c43))
* **site:** an equipment panel on the paperdoll page ([7083f68](https://github.com/gfargo/pixelkiln/commit/7083f6854a1c1a8c9da2a9f7f2d4a27a20f2c937))
* **site:** draw full trousers for the equipment panel ([813d91e](https://github.com/gfargo/pixelkiln/commit/813d91e6a68fd87668ae390be4db4f378dbe4ee8))

# [0.151.0](https://github.com/gfargo/pixelkiln/compare/v0.150.0...v0.151.0) (2026-12-03)


### Features

* **site:** share card with the knight and the kiln mark, and a game-ready tagline ([54d9b5c](https://github.com/gfargo/pixelkiln/commit/54d9b5c6100fd4bd897a4de1ff64bea3b510a38f))

# [0.150.0](https://github.com/gfargo/pixelkiln/compare/v0.149.0...v0.150.0) (2026-11-27)


### Features

* check a paperdoll layer's sheet fit at plan time and remove frames a shorter loop leaves behind ([76e2246](https://github.com/gfargo/pixelkiln/commit/76e224681efd5ee9ff0e223da108f4e778812a7b)), closes [#415](https://github.com/gfargo/pixelkiln/issues/415)
* layer.anchor continues a split paperdoll outfit from a layer already made ([2bdcfc2](https://github.com/gfargo/pixelkiln/commit/2bdcfc2e5762e66a4ab37b898ab0c1fe9b9f8338)), closes [#415](https://github.com/gfargo/pixelkiln/issues/415)
* trim the bare fringe under a paperdoll layer, flatten layers into the frames, and preview them as GIFs ([74f597c](https://github.com/gfargo/pixelkiln/commit/74f597cc9109d8b27a649937e0db432272d1477a)), closes [#415](https://github.com/gfargo/pixelkiln/issues/415) [#417](https://github.com/gfargo/pixelkiln/issues/417)

# [0.149.0](https://github.com/gfargo/pixelkiln/compare/v0.148.1...v0.149.0) (2026-11-27)


### Features

* per-frame layer mask, cover keying, and free layer preview ([fc5593b](https://github.com/gfargo/pixelkiln/commit/fc5593baed011fdab86477c7ed87e843e2713e48)), closes [#413](https://github.com/gfargo/pixelkiln/issues/413)

## [0.148.1](https://github.com/gfargo/pixelkiln/compare/v0.148.0...v0.148.1) (2026-11-27)


### Bug Fixes

* **clean:** keep a figure's own dark clothing when cleaning loop frames ([9c66beb](https://github.com/gfargo/pixelkiln/commit/9c66bebda6ff263c550c33abd7858553be394e20)), closes [#414](https://github.com/gfargo/pixelkiln/issues/414) [#414](https://github.com/gfargo/pixelkiln/issues/414)
* **plan:** a mirrored layer is current once it is re-flipped ([370164e](https://github.com/gfargo/pixelkiln/commit/370164efcec4860ac3aa4b9f7fc336c20f6474c6)), closes [#418](https://github.com/gfargo/pixelkiln/issues/418)

# [0.148.0](https://github.com/gfargo/pixelkiln/compare/v0.147.0...v0.148.0) (2026-11-26)


### Bug Fixes

* adopt --dry-run writes nothing online ([f080c4e](https://github.com/gfargo/pixelkiln/commit/f080c4e7a27396c8655484cce724a681546c4413)), closes [#407](https://github.com/gfargo/pixelkiln/issues/407)
* adopt --local records frame sets from their ordered frames ([37494d3](https://github.com/gfargo/pixelkiln/commit/37494d3419b7461c4d79c9ef443c5f0216652201)), closes [#408](https://github.com/gfargo/pixelkiln/issues/408)


### Features

* pixminimax mode for character animations ([8c28c01](https://github.com/gfargo/pixelkiln/commit/8c28c01e987c0f3dfd3f70933b8d702d40c2ffab)), closes [#409](https://github.com/gfargo/pixelkiln/issues/409)

# [0.147.0](https://github.com/gfargo/pixelkiln/compare/v0.146.0...v0.147.0) (2026-11-26)


### Features

* --accept-first takes every asset's first candidate ([76555df](https://github.com/gfargo/pixelkiln/commit/76555df34c3269eb8cd478b0fae62db7da3d7276))

# [0.146.0](https://github.com/gfargo/pixelkiln/compare/v0.145.0...v0.146.0) (2026-11-26)


### Features

* **recipes:** bundle the ComfyUI pose frame-set recipe ([e78c4bd](https://github.com/gfargo/pixelkiln/commit/e78c4bd698af6a17244d3109cf978fe8ef8cf6e0)), closes [#79](https://github.com/gfargo/pixelkiln/issues/79)

# [0.145.0](https://github.com/gfargo/pixelkiln/compare/v0.144.2...v0.145.0) (2026-11-26)


### Features

* times of day for parallax sets ([6cd4a65](https://github.com/gfargo/pixelkiln/commit/6cd4a6553c6fdb0a1f7b9d6c804da800dfdc4c42))

## [0.144.2](https://github.com/gfargo/pixelkiln/compare/v0.144.1...v0.144.2) (2026-11-26)


### Bug Fixes

* **pixellab:** measure the remaining routes and fix what the run found ([#401](https://github.com/gfargo/pixelkiln/issues/401)) ([446880f](https://github.com/gfargo/pixelkiln/commit/446880f4e49f51c8819728ded1ad5de361557cd5))

## [0.144.1](https://github.com/gfargo/pixelkiln/compare/v0.144.0...v0.144.1) (2026-11-25)


### Bug Fixes

* mended armour, spear slid clear of the cape, held items laid down in a fall ([d149203](https://github.com/gfargo/pixelkiln/commit/d149203af10c49490c01214bb663c07e66b1a376))

# [0.144.0](https://github.com/gfargo/pixelkiln/compare/v0.143.0...v0.144.0) (2026-11-25)


### Features

* loop whole pictures in pixelkiln parallax ([20ea079](https://github.com/gfargo/pixelkiln/commit/20ea079501c90b161c63fbb065397a2d0fba886c))

# [0.143.0](https://github.com/gfargo/pixelkiln/compare/v0.142.2...v0.143.0) (2026-11-25)


### Features

* read a style's palette from a Lospec, GIMP, or Paint.NET file ([153f98e](https://github.com/gfargo/pixelkiln/commit/153f98e5e0f3e35b06d8958da6f1cb42711a9c8e))

## [0.142.2](https://github.com/gfargo/pixelkiln/compare/v0.142.1...v0.142.2) (2026-11-25)

## [0.142.1](https://github.com/gfargo/pixelkiln/compare/v0.142.0...v0.142.1) (2026-11-25)


### Bug Fixes

* lining under worn items, cape clear of arms and weapons, stock motions held in both hands ([1785918](https://github.com/gfargo/pixelkiln/commit/17859181e2158366f2bd5488f188e1ddcfc81232))

# [0.142.0](https://github.com/gfargo/pixelkiln/compare/v0.141.0...v0.142.0) (2026-11-25)


### Bug Fixes

* held items clear of the trunk, two-sided armour, download line on phones ([2e05992](https://github.com/gfargo/pixelkiln/commit/2e059920db6fdb0f68ad4958482353a89d1b405c))


### Features

* dithered foot and tints in pixelkiln parallax ([fd13709](https://github.com/gfargo/pixelkiln/commit/fd1370913c371c1e29a1d16700aa24f6a71b9592))

# [0.141.0](https://github.com/gfargo/pixelkiln/compare/v0.140.0...v0.141.0) (2026-11-25)


### Features

* silhouette runs in pixelkiln parallax ([70b383b](https://github.com/gfargo/pixelkiln/commit/70b383bc84faa9121582bca241e5b04863e5de5b))

# [0.140.0](https://github.com/gfargo/pixelkiln/compare/v0.139.3...v0.140.0) (2026-11-24)


### Bug Fixes

* parallax exports checked in Tiled and Phaser, LDtk placement at any speed ([41a577b](https://github.com/gfargo/pixelkiln/commit/41a577b1490f11dc21194f744842b4cc2c5d2f67))


### Features

* pixelkiln parallax preview and export ([4567dea](https://github.com/gfargo/pixelkiln/commit/4567deaa8efc7154942183d99de503c3113fb518))

## [0.139.3](https://github.com/gfargo/pixelkiln/compare/v0.139.2...v0.139.3) (2026-11-24)

## [0.139.2](https://github.com/gfargo/pixelkiln/compare/v0.139.1...v0.139.2) (2026-11-24)

## [0.139.1](https://github.com/gfargo/pixelkiln/compare/v0.139.0...v0.139.1) (2026-11-24)

# [0.139.0](https://github.com/gfargo/pixelkiln/compare/v0.138.2...v0.139.0) (2026-11-23)


### Features

* RD Lite provider update, reference images and a 4-image cap ([c947451](https://github.com/gfargo/pixelkiln/commit/c947451d331dd547d31f7a5e46d8aa448b920da0))

## [0.138.2](https://github.com/gfargo/pixelkiln/compare/v0.138.1...v0.138.2) (2026-11-23)

## [0.138.1](https://github.com/gfargo/pixelkiln/compare/v0.138.0...v0.138.1) (2026-11-23)


### Bug Fixes

* plan Retro Diffusion stills at the flat live quote prices ([dea071c](https://github.com/gfargo/pixelkiln/commit/dea071cd64fc5ed3ec6872dc785075a1f914dcc8))

# [0.138.0](https://github.com/gfargo/pixelkiln/compare/v0.137.0...v0.138.0) (2026-11-23)


### Features

* parallax backgrounds research note and skill reference ([2d8b8c3](https://github.com/gfargo/pixelkiln/commit/2d8b8c32519212c10301e53471ea15ec42f8061a))
* parallax research steps 13 to 17 with pictures ([e5cf24b](https://github.com/gfargo/pixelkiln/commit/e5cf24bc7f281a45e24710a19260bce9d236490e))

# [0.137.0](https://github.com/gfargo/pixelkiln/compare/v0.136.0...v0.137.0) (2026-11-23)


### Features

* shield motions for a sword and shield, research step 59 ([e3fc202](https://github.com/gfargo/pixelkiln/commit/e3fc20207d3e4d38182013beb34fa1b94076d8bd))

# [0.136.0](https://github.com/gfargo/pixelkiln/compare/v0.135.0...v0.136.0) (2026-11-22)


### Features

* a cut and a thrust that carry the character forward, research step 58 ([2e9c350](https://github.com/gfargo/pixelkiln/commit/2e9c3506aa0c864086a10625543023cfb7e90794))

# [0.135.0](https://github.com/gfargo/pixelkiln/compare/v0.134.0...v0.135.0) (2026-11-22)


### Features

* root motion for walks, runs and the spear advance, research step 57 ([f0c493e](https://github.com/gfargo/pixelkiln/commit/f0c493eba67e159644820b5109f9e2aa7fa0e2d5))

# [0.134.0](https://github.com/gfargo/pixelkiln/compare/v0.133.0...v0.134.0) (2026-11-22)


### Features

* **site:** a spear advance that keeps the stance, research step 56 ([5a34a49](https://github.com/gfargo/pixelkiln/commit/5a34a49d151605d3cedaca536ef864254d1c9f07))

# [0.133.0](https://github.com/gfargo/pixelkiln/compare/v0.132.0...v0.133.0) (2026-11-21)


### Features

* redesign the pick page as a keyboard-first review queue ([#371](https://github.com/gfargo/pixelkiln/issues/371)) ([ca38c44](https://github.com/gfargo/pixelkiln/commit/ca38c4408eadb95dd580eb9b25560a6f3677e8a3))

# [0.132.0](https://github.com/gfargo/pixelkiln/compare/v0.131.0...v0.132.0) (2026-11-21)


### Features

* **site:** a side-on spear stance, research step 55 ([330b82d](https://github.com/gfargo/pixelkiln/commit/330b82db8b9fc59fca6ea08cf4df1b05e04a14f2))

# [0.131.0](https://github.com/gfargo/pixelkiln/compare/v0.130.0...v0.131.0) (2026-11-21)


### Bug Fixes

* cache review candidates locally so apply survives an expired provider job ([#369](https://github.com/gfargo/pixelkiln/issues/369)) ([b1527b9](https://github.com/gfargo/pixelkiln/commit/b1527b98f584d1b6678728e84d99557dcb5f690d))
* gen --yes accepts single-candidate assets instead of blocking on the pick page ([#373](https://github.com/gfargo/pixelkiln/issues/373)) ([bc6b38f](https://github.com/gfargo/pixelkiln/commit/bc6b38f79ab3953852504eb3392ce92d31e165a3)), closes [#370](https://github.com/gfargo/pixelkiln/issues/370)


### Features

* **site:** the spear's rear elbow out at the side, research step 54 ([17ef9b1](https://github.com/gfargo/pixelkiln/commit/17ef9b1a9e7f06d1da6bbd9df7ec4f385d3b83c9))

# [0.130.0](https://github.com/gfargo/pixelkiln/compare/v0.129.0...v0.130.0) (2026-11-21)


### Features

* **site:** a spear with the hands apart, research step 53 ([6c9fb3b](https://github.com/gfargo/pixelkiln/commit/6c9fb3b54d97c0cd90c9e41ba36097841ab21511))

# [0.129.0](https://github.com/gfargo/pixelkiln/compare/v0.128.0...v0.129.0) (2026-11-21)


### Features

* **site:** footwork for the two-handed attack, research step 52 ([ac58f5e](https://github.com/gfargo/pixelkiln/commit/ac58f5e26dcfcec371b5a458c54611f8a4212ee6))

# [0.128.0](https://github.com/gfargo/pixelkiln/compare/v0.127.0...v0.128.0) (2026-11-21)


### Features

* **site:** motions made for two hands, research step 51 ([4b157dc](https://github.com/gfargo/pixelkiln/commit/4b157dc35b4ca4da6228f1863f7f4543c871f1e7))

# [0.127.0](https://github.com/gfargo/pixelkiln/compare/v0.126.0...v0.127.0) (2026-11-21)


### Features

* **site:** two hands on one grip, research step 50 ([1d9fc25](https://github.com/gfargo/pixelkiln/commit/1d9fc251f58c32b12600d07d0ff0709c4f171197))

# [0.126.0](https://github.com/gfargo/pixelkiln/compare/v0.125.0...v0.126.0) (2026-11-21)


### Features

* **site:** the left hand and a shield, research step 49 ([414fa5a](https://github.com/gfargo/pixelkiln/commit/414fa5a215540ef5c6567e2e6fc717fcaa674d23))

# [0.125.0](https://github.com/gfargo/pixelkiln/compare/v0.124.0...v0.125.0) (2026-11-21)


### Features

* **site:** a sword in a hand drawn as a fist, research step 48 ([af9a96a](https://github.com/gfargo/pixelkiln/commit/af9a96a14977c97f353d1a91dd5db10c4b7f3b0b))

# [0.124.0](https://github.com/gfargo/pixelkiln/compare/v0.123.0...v0.124.0) (2026-11-20)


### Features

* **site:** a cape that swings, research step 45 ([0f67980](https://github.com/gfargo/pixelkiln/commit/0f6798095b2a376383b3ef4a8a03688349365db7))
* **site:** a character assembled from separate item meshes, and research steps 26 to 28 ([5c067cb](https://github.com/gfargo/pixelkiln/commit/5c067cb87d7c157a7e2df0d5a2d0ebf01975b210))
* **site:** a live rigged mesh on the paperdoll page, and the research behind it ([ab4fcaa](https://github.com/gfargo/pixelkiln/commit/ab4fcaaec871d3136e291d148e594569f50b192a))
* **site:** a page and a guide of their own for 3D characters ([d6a1b2d](https://github.com/gfargo/pixelkiln/commit/d6a1b2dc5f8c9e928f2175607cfde03c70e58367))
* **site:** a thinned model with baked paint and relief on a humanoid skeleton, research steps 41 and 42 ([87147a3](https://github.com/gfargo/pixelkiln/commit/87147a3ac0fb254a9731f32e18f0f97b4f4e3985))
* **site:** A-pose characters with smoother meshes and a palette pass, and research steps 21 to 25 ([2697b65](https://github.com/gfargo/pixelkiln/commit/2697b65497202b5552cb383c551953d13e552d07))
* **site:** characters painted by Hunyuan3D's paint stage, and research steps 17 to 20 ([881b49d](https://github.com/gfargo/pixelkiln/commit/881b49defe85a306521dec7b7b132557bbf8c60b))
* **site:** finger bones and a held sword, research step 47 ([51962a3](https://github.com/gfargo/pixelkiln/commit/51962a3b2861309a5c138c0739cde2f650bb03cd))
* **site:** hide the skin under worn items, and research step 30 ([c012720](https://github.com/gfargo/pixelkiln/commit/c01272037a0a40d1cb2351cf9ff94ed1588f5128))
* **site:** item edges taken from the paint and a colour fault fixed in the bake, research step 36 ([9d9d54e](https://github.com/gfargo/pixelkiln/commit/9d9d54eb269eecd24c57ba31c94bc26194c72e2a))
* **site:** paint views from above and below, research step 44 ([44c826a](https://github.com/gfargo/pixelkiln/commit/44c826acbbcccd28e6c048e9df1c6e1a6f2fc5bc))
* **site:** painted textures on the separate parts, and research step 29 ([51b14e8](https://github.com/gfargo/pixelkiln/commit/51b14e85574f4fc87a1eab3e4cc7740075e9624c))
* **site:** stock animations retargeted onto the character, research step 43 ([1639046](https://github.com/gfargo/pixelkiln/commit/1639046ac39fd83ded7d466dac80888c06cd4cba))
* **site:** the character as sprite cards on its skeleton, and research step 31 ([e3cbcee](https://github.com/gfargo/pixelkiln/commit/e3cbcee14456a1479ea6dd84144e4ca9e7c92c5b))
* **site:** the first body's items on a second body, research step 46 ([3336021](https://github.com/gfargo/pixelkiln/commit/33360217b0dfbcf8b25cfb31e04848a9f1565640))
* **site:** the parts model rebuilt from 256 pixel sprites, research step 40 ([aa289a9](https://github.com/gfargo/pixelkiln/commit/aa289a95178601d93867dfea7f7f01e15c4e6e0b))
* **site:** the parts model rebuilt from redrawn pictures, and research step 35 ([5ac87a0](https://github.com/gfargo/pixelkiln/commit/5ac87a0190c5ff15cf4aadf0fdf4375993ba0838))

# [0.123.0](https://github.com/gfargo/pixelkiln/compare/v0.122.1...v0.123.0) (2026-11-20)


### Features

* **skeleton:** custom rigs for props, capes and tails, and written motion ([1057e86](https://github.com/gfargo/pixelkiln/commit/1057e86beb53587be4e12cc8e9cc87e79e93a1d7))

## [0.122.1](https://github.com/gfargo/pixelkiln/compare/v0.122.0...v0.122.1) (2026-11-20)


### Bug Fixes

* the adventurer's skeleton estimate was right; draw eyes and ears in grey ([5af410b](https://github.com/gfargo/pixelkiln/commit/5af410baf5a7c3f8ffb33c39ea3b2bb29364e9ec))

# [0.122.0](https://github.com/gfargo/pixelkiln/compare/v0.121.1...v0.122.0) (2026-11-19)


### Bug Fixes

* **site:** show skeletons on the bare paperdoll base, whose estimate is right ([1b12ae1](https://github.com/gfargo/pixelkiln/commit/1b12ae18ef6cbd8fd6cad1d0aadb6e0b257d4efa))


### Features

* **site:** a Skeletons and rigging page and guide ([4f2b29d](https://github.com/gfargo/pixelkiln/commit/4f2b29d72a93960cb02e8c076981745280b3ccc5))

## [0.121.1](https://github.com/gfargo/pixelkiln/compare/v0.121.0...v0.121.1) (2026-11-19)


### Bug Fixes

* **character:** never send a portrait a seed; PixelLab ignores the character when given one ([a7b8863](https://github.com/gfargo/pixelkiln/commit/a7b886301e197bd5077faa265cf4be6bb89386d9)), closes [#352](https://github.com/gfargo/pixelkiln/issues/352)
* derive without a provider key, and say what a derived asset in a quality style waits for ([2226f56](https://github.com/gfargo/pixelkiln/commit/2226f5662534aae7d19ecf19b02e976f54c3ef27)), closes [#301](https://github.com/gfargo/pixelkiln/issues/301) [#301](https://github.com/gfargo/pixelkiln/issues/301)

# [0.121.0](https://github.com/gfargo/pixelkiln/compare/v0.120.0...v0.121.0) (2026-11-19)


### Features

* **character:** pin and record a portrait's seed, and let it skip the upstream attach ([0e51a98](https://github.com/gfargo/pixelkiln/commit/0e51a98b448c2eb42d673df493a0315d464acc9e)), closes [#238](https://github.com/gfargo/pixelkiln/issues/238)

# [0.120.0](https://github.com/gfargo/pixelkiln/compare/v0.119.1...v0.120.0) (2026-11-19)


### Features

* **export:** warn when a terrain tile's role is not in its set's terrainTiles ([c7204e3](https://github.com/gfargo/pixelkiln/commit/c7204e3fa16a50c0cdc6ccf2087937f710c44428))
* **site:** stone ramp and lit doorways in the stacked dungeon hall ([0be9c6b](https://github.com/gfargo/pixelkiln/commit/0be9c6baad31395d9744796445ac9f902264d67a))

## [0.119.1](https://github.com/gfargo/pixelkiln/compare/v0.119.0...v0.119.1) (2026-11-19)

# [0.119.0](https://github.com/gfargo/pixelkiln/compare/v0.118.0...v0.119.0) (2026-11-19)


### Bug Fixes

* **site:** smaller brush dots at phone width ([a4cc813](https://github.com/gfargo/pixelkiln/commit/a4cc8132821a89ea9753f0e6d72d129f44400b34))


### Features

* **site:** the terrain brush paints every set on the page ([5e13d48](https://github.com/gfargo/pixelkiln/commit/5e13d48e6e914032418414ec21384d4320f1c1d2))

# [0.118.0](https://github.com/gfargo/pixelkiln/compare/v0.117.0...v0.118.0) (2026-11-19)


### Bug Fixes

* **export:** tiles meet their rules, and Godot paints every border ([22b848b](https://github.com/gfargo/pixelkiln/commit/22b848bf1b202d814f7956bc754995cfd84fa286))


### Features

* **export:** isometric tile geometry for Godot and Tiled ([49815eb](https://github.com/gfargo/pixelkiln/commit/49815ebb89a5e9c2f6d2ceaeed90019d6560f0c1))
* **site:** a three-tier stone hall from the building kit ([005042e](https://github.com/gfargo/pixelkiln/commit/005042ee6f21571cf4df865aa985604aa8c827fe))
* **site:** isometric tiles from real PixelLab runs, and what they showed ([e342cd4](https://github.com/gfargo/pixelkiln/commit/e342cd4af2c7437f1f47e369c0f4c41f96845fc9))
* **site:** stairs on half blocks, and a side room with an east ramp ([9dbea3d](https://github.com/gfargo/pixelkiln/commit/9dbea3d23f8394184433236119dfd265a440e4ef))
* **site:** the isometric sets painted in Godot ([5cdae5a](https://github.com/gfargo/pixelkiln/commit/5cdae5aee380d53c17720e48766582af74d94b3d))

# [0.117.0](https://github.com/gfargo/pixelkiln/compare/v0.116.0...v0.117.0) (2026-11-19)


### Features

* **site:** the terrain brush paints three terrains from real connected sets ([5916791](https://github.com/gfargo/pixelkiln/commit/5916791747dad153cf870a04a6ced981c582beab))

# [0.116.0](https://github.com/gfargo/pixelkiln/compare/v0.115.2...v0.116.0) (2026-11-19)


### Features

* **site:** a live terrain brush, an engine screenshot and a merged-sets figure on /tiles ([4ef057d](https://github.com/gfargo/pixelkiln/commit/4ef057d4150005a9208a286b265bf9aa919ebe54))

## [0.115.2](https://github.com/gfargo/pixelkiln/compare/v0.115.1...v0.115.2) (2026-11-19)

## [0.115.1](https://github.com/gfargo/pixelkiln/compare/v0.115.0...v0.115.1) (2026-11-18)

# [0.115.0](https://github.com/gfargo/pixelkiln/compare/v0.114.0...v0.115.0) (2026-11-18)


### Features

* **export:** merge connected terrain sets into one tileset ([4109532](https://github.com/gfargo/pixelkiln/commit/41095324823e260abfa34ff320bdd090294fb760))

# [0.114.0](https://github.com/gfargo/pixelkiln/compare/v0.113.0...v0.114.0) (2026-11-18)


### Features

* **site:** tiles and terrain joins the home-page hub ([c7082b5](https://github.com/gfargo/pixelkiln/commit/c7082b5f160a770ec0e6ce47193dc92b71e3c952))

# [0.113.0](https://github.com/gfargo/pixelkiln/compare/v0.112.0...v0.113.0) (2026-11-18)


### Features

* **site:** a tiles and terrain page ([c47ef05](https://github.com/gfargo/pixelkiln/commit/c47ef05c3dc5569099201413cbbb2c8c061e953c))
* **site:** LDtk on the tiles page and in the tiles feature copy ([61a34bc](https://github.com/gfargo/pixelkiln/commit/61a34bc71fedc39414191e3ea67575036d247f68))

# [0.112.0](https://github.com/gfargo/pixelkiln/compare/v0.111.0...v0.112.0) (2026-11-18)


### Bug Fixes

* **export:** write LDtk names the way LDtk does, and record the check in LDtk ([4c13785](https://github.com/gfargo/pixelkiln/commit/4c137854fb01adb4bb5dc8bdaae5445446defa0a))


### Features

* **export:** LDtk project export for tilesets ([c10b5ce](https://github.com/gfargo/pixelkiln/commit/c10b5ce8171f636ed59cb4b841071325839cc96b))

# [0.111.0](https://github.com/gfargo/pixelkiln/compare/v0.110.0...v0.111.0) (2026-11-18)


### Features

* **model:** resolve the file a game should load for each model ([3e3d1cb](https://github.com/gfargo/pixelkiln/commit/3e3d1cb00cc40f08893f251b6ddf0194c85e888d))
* **site:** pixel-vfx-codex on the effects page and catalog ([2d24e1b](https://github.com/gfargo/pixelkiln/commit/2d24e1bd98bb46a887173fa62f951b6d63f1374a))
* **vfx:** render effects locally from pixel-vfx-codex ([84d2abb](https://github.com/gfargo/pixelkiln/commit/84d2abb82acbcb4c770cc6e17895ef44722c8a8e))

# [0.110.0](https://github.com/gfargo/pixelkiln/compare/v0.109.0...v0.110.0) (2026-11-18)


### Bug Fixes

* **gallery:** model thumbnails are cropped to the model ([30ff3c9](https://github.com/gfargo/pixelkiln/commit/30ff3c9638f9160f30b4a4f59d5bc66935dab940))


### Features

* **cli:** pixelkiln model, and the agent skill for 3D models ([efafcfb](https://github.com/gfargo/pixelkiln/commit/efafcfb7b10b5ca7046462c1925eee0d730d2c8d))
* **editor:** guide layers in the editor bridge (protocol 5) ([be649bd](https://github.com/gfargo/pixelkiln/commit/be649bd816d0b77f68a20dbebda0c20d882bfcd1))
* **editor:** pin the protocol 5 build (editor-pixelorama-v1.2.2-pk.31) ([1315320](https://github.com/gfargo/pixelkiln/commit/131532040224ddf7802729473e90c365a26da632))
* **gallery:** a live 3D view beside the texture editor, with draggable widths ([89f89cc](https://github.com/gfargo/pixelkiln/commit/89f89cc58aa0d80bfbf49be929bc05a450be3e08))
* **gallery:** model cards show the model, rendered ([62dfc6d](https://github.com/gfargo/pixelkiln/commit/62dfc6da2444068691886ff0c2f43d6ea3972275))
* **gallery:** preview a 3D model, paint its textures, open it in Blender ([0b5c53c](https://github.com/gfargo/pixelkiln/commit/0b5c53c3c8e7cf276aa67d12fc81fcaaa381ec8f))
* **models:** normal map detail from PixelLab ([36f9bee](https://github.com/gfargo/pixelkiln/commit/36f9beec23bbdbfb5248714d782006c952bd9609))
* **models:** normal map detail from the figure's own sprites, and posing ([c4f4e52](https://github.com/gfargo/pixelkiln/commit/c4f4e52962a6680cf0168137aa6ef996f721ab2e))
* **models:** paint a model's normal maps ([bebd888](https://github.com/gfargo/pixelkiln/commit/bebd8883a61cc434b4b33c452636c7ed5478d1d0))

# [0.109.0](https://github.com/gfargo/pixelkiln/compare/v0.108.1...v0.109.0) (2026-11-18)


### Features

* **site:** provider updates get their own page, a back-to-top button, and a steadier paperdoll builder ([630a602](https://github.com/gfargo/pixelkiln/commit/630a60253aa389e556463e9eb06aabb5ab7f4980))
* **site:** the docs pages read and fit better ([ac8e05c](https://github.com/gfargo/pixelkiln/commit/ac8e05c01f4e48ac2023f43cbf8032e32e738fef))

## [0.108.1](https://github.com/gfargo/pixelkiln/compare/v0.108.0...v0.108.1) (2026-11-18)


### Bug Fixes

* **site:** the effects catalog plays every pixelfx effect ([20e5529](https://github.com/gfargo/pixelkiln/commit/20e5529e0bd11a07b2caa4f79252e43b95c38c4b))

# [0.108.0](https://github.com/gfargo/pixelkiln/compare/v0.107.0...v0.108.0) (2026-11-18)


### Features

* **site:** a fuller header menu, and a jump list that wraps ([4cad4b3](https://github.com/gfargo/pixelkiln/commit/4cad4b3b604ab95e4ded06d556f58b6843c0568c))
* **site:** an effects catalog of every preset and pixelfx effect ([4343dbe](https://github.com/gfargo/pixelkiln/commit/4343dbe780a293fc7ab36e1c584d2abe1b216876))
* **site:** every preset in the effects catalog is animated ([0cbdd83](https://github.com/gfargo/pixelkiln/commit/0cbdd836429a7b9afeeeece5778057c9c2a7e6f7))
* **site:** one type scale, tighter rhythm, and varied effect rows ([dce0c47](https://github.com/gfargo/pixelkiln/commit/dce0c472ad96922c0c78b19883a2dcfca9a776e5))

# [0.107.0](https://github.com/gfargo/pixelkiln/compare/v0.106.0...v0.107.0) (2026-11-17)


### Features

* **site:** effects around objects, measured, on the effects page ([29d94c4](https://github.com/gfargo/pixelkiln/commit/29d94c4ff16ffbea1814b67d1cd1d6b047da22dd))
* **site:** pixelfx effects placed on an object, on the effects page ([9747989](https://github.com/gfargo/pixelkiln/commit/9747989e76c66d851454b2d8643a3f1e680e32c5))
* **site:** the effects page covers placement, controls, files and library calls ([8a26d12](https://github.com/gfargo/pixelkiln/commit/8a26d126ea92ad67b91bd7e075972ebbccc698b3))
* **vfx:** render effects locally from the pixelfx library ([5b9334e](https://github.com/gfargo/pixelkiln/commit/5b9334ebb9034aa43e37153fbde0728cfb8d88d0))

# [0.106.0](https://github.com/gfargo/pixelkiln/compare/v0.105.1...v0.106.0) (2026-11-17)


### Features

* **site:** a sixteen-direction turnaround viewer, and the research behind it ([d13621c](https://github.com/gfargo/pixelkiln/commit/d13621c6c27d17d52770e042913627354f333f60))

## [0.105.1](https://github.com/gfargo/pixelkiln/compare/v0.105.0...v0.105.1) (2026-11-17)


### Bug Fixes

* **gallery:** the studio focuses its id field at once, not on a timer ([2d6d74b](https://github.com/gfargo/pixelkiln/commit/2d6d74bc4a01868c26ca385d63440b1c40aab33d))

# [0.105.0](https://github.com/gfargo/pixelkiln/compare/v0.104.1...v0.105.0) (2026-11-17)


### Bug Fixes

* **character:** cleaning no longer erases a limb drawn in deep shadow ([2e8e747](https://github.com/gfargo/pixelkiln/commit/2e8e7472010981a2bc6ff19ac45a3040cc719398))
* **docs:** the provider check reads the section the provider results moved to ([ac00bfe](https://github.com/gfargo/pixelkiln/commit/ac00bfecd9dd6ed1091696e2b487b4e49657eb2d))


### Features

* **character:** grasp, a grip pass for placed items ([2a9b897](https://github.com/gfargo/pixelkiln/commit/2a9b897eada57d3abc1aca6b29d544876f97ba91))
* **character:** held items pinned to a hand, and an anchors command ([45de908](https://github.com/gfargo/pixelkiln/commit/45de90872f4ffa35a996c91685cec534304c8c5f))
* **character:** key skin only inside a layer's mask ([783a8ff](https://github.com/gfargo/pixelkiln/commit/783a8ff7f6529886e32678c708396e9e072388ab))
* **character:** layer regions and padding for hats and held items ([bf06981](https://github.com/gfargo/pixelkiln/commit/bf069814b7627a41d87ddffaad3f33095301643a))
* **character:** offset, a per-layer pixel nudge ([8e92d19](https://github.com/gfargo/pixelkiln/commit/8e92d19793cf2be6635734f8f22c161c8bc33980))
* **character:** paperdoll layers and loop cleaning ([a7b3e25](https://github.com/gfargo/pixelkiln/commit/a7b3e25d5ce0e80d3d535c937bcc3c2d97f02922))
* **character:** scale and a centre grip for placed items ([e1afe7f](https://github.com/gfargo/pixelkiln/commit/e1afe7f2530c8567fff16631eef1cc80453596db))
* **character:** tidy clothing layers so one garment comes out alone ([e34f336](https://github.com/gfargo/pixelkiln/commit/e34f3366423d8fe3a3367497f65926338bccf6c9))
* recolour a whole layer for free, and pair layers with frames in the packed atlas ([3ed531e](https://github.com/gfargo/pixelkiln/commit/3ed531ec98d5b486d984a0ad80ad8b826cf07c33))
* redraw single frames of a paperdoll layer ([b11c707](https://github.com/gfargo/pixelkiln/commit/b11c707bde374fb9e9f23e92436771dd808919ae))
* **site:** a character builder from thirteen paperdoll layers ([547fd8a](https://github.com/gfargo/pixelkiln/commit/547fd8a23804056d3ea329086fabcd4cdb895071))
* **site:** a hero that shows a real character and its receipt ([d269ea0](https://github.com/gfargo/pixelkiln/commit/d269ea087f7b2bf6103f462cf70eed8698eaa919))
* **site:** fantasy layer set for the character builder, with looks ([74a937a](https://github.com/gfargo/pixelkiln/commit/74a937a711bf3d868e3c5af284b19a39b8171b79))
* **site:** feature pages, a hub on the home page, and header menus ([687f424](https://github.com/gfargo/pixelkiln/commit/687f4244dd8bf8096f7e8c270086422c262aaa84))
* **site:** restyle every section to the design rules, and give each feature page a picture ([4ae7a91](https://github.com/gfargo/pixelkiln/commit/4ae7a9162910c097bd9c3a4669660007892ff977))
* skin tones in the character builder, and hue-shift limited to a reference's colours ([5080a2c](https://github.com/gfargo/pixelkiln/commit/5080a2cfd66329dce50b71a33486b1e527815386))

## [0.104.1](https://github.com/gfargo/pixelkiln/compare/v0.104.0...v0.104.1) (2026-11-14)

# [0.104.0](https://github.com/gfargo/pixelkiln/compare/v0.103.0...v0.104.0) (2026-11-14)


### Features

* **pixflux:** direction, isometric and backgroundRemoval ([d6012ec](https://github.com/gfargo/pixelkiln/commit/d6012ecea6e125cc64ae15f16c110fae17398e02))

# [0.103.0](https://github.com/gfargo/pixelkiln/compare/v0.102.2...v0.103.0) (2026-11-14)


### Features

* **pixflux:** textGuidanceScale for pixflux styles ([60f2938](https://github.com/gfargo/pixelkiln/commit/60f293890cac85e62c616f46265b33a834f8fddd))

## [0.102.2](https://github.com/gfargo/pixelkiln/compare/v0.102.1...v0.102.2) (2026-11-14)


### Bug Fixes

* **pixflux:** send the style's view when it states one ([2c97a8b](https://github.com/gfargo/pixelkiln/commit/2c97a8bb96a0813b3803436b97c61e1cbbb0ec46))

## [0.102.1](https://github.com/gfargo/pixelkiln/compare/v0.102.0...v0.102.1) (2026-11-14)


### Bug Fixes

* **pixflux:** send the style's outline, shading and detail ([4f5c3fe](https://github.com/gfargo/pixelkiln/commit/4f5c3fe7c2d3a61a71a0863e715cc41ea49e4106))

# [0.102.0](https://github.com/gfargo/pixelkiln/compare/v0.101.0...v0.102.0) (2026-11-14)


### Features

* **asset:** import your own tileset or tiles, and save edited pixels back ([704aa3d](https://github.com/gfargo/pixelkiln/commit/704aa3dc2469453b140d92265c5cae8c4b83e8af))
* **talk:** talking portraits with free lip-sync ([263120e](https://github.com/gfargo/pixelkiln/commit/263120ef72e17719ac5457a58d34c12d45da7390))
* **vfx:** animated sprites for the VFX artist ([426b7d1](https://github.com/gfargo/pixelkiln/commit/426b7d1a287fc2738b9d9fe8af16ebaa2d2a9669))

# [0.101.0](https://github.com/gfargo/pixelkiln/compare/v0.100.0...v0.101.0) (2026-11-14)


### Features

* **tiles:** elevation, step slope, boundary meander and roof profile ([b35b544](https://github.com/gfargo/pixelkiln/commit/b35b544b3313272ce958669676959f8ede1d2915))

# [0.100.0](https://github.com/gfargo/pixelkiln/compare/v0.99.0...v0.100.0) (2026-11-14)


### Features

* **pixellab:** initImage and initImageStrength for pixflux, map and isometricTile ([f4e3cd9](https://github.com/gfargo/pixelkiln/commit/f4e3cd977c540d818431f8564b9ed5f722a5ac34))

# [0.99.0](https://github.com/gfargo/pixelkiln/compare/v0.98.0...v0.99.0) (2026-11-14)


### Features

* **normal-map:** lite and pro modes, kind, strength and the shape controls ([8ef6aa3](https://github.com/gfargo/pixelkiln/commit/8ef6aa36bb8d3e60afeec95d0b7bb37c95b6a9fc))

# [0.98.0](https://github.com/gfargo/pixelkiln/compare/v0.97.0...v0.98.0) (2026-11-14)


### Features

* **terrain:** tileset reference images, sidescroller modes and the new shape options ([46382a8](https://github.com/gfargo/pixelkiln/commit/46382a8785d5e7287abbb9209f20ea943832b568))

# [0.97.0](https://github.com/gfargo/pixelkiln/compare/v0.96.1...v0.97.0) (2026-11-14)


### Features

* **pixellab:** `pixelkiln asset` for import, 8-direction expansion, canvas, mirror and export; `pixelate --pro` ([5ce4d09](https://github.com/gfargo/pixelkiln/commit/5ce4d0955f861a7ec0edef6b87b9135f65fd4f1b))
* **pixellab:** `pixelkiln ui` for splitting UI panels, element states and 9-slice ([9817b82](https://github.com/gfargo/pixelkiln/commit/9817b822baed32199b283a271cae0ff63fa3d371))
* **pixellab:** music and sound effects as `pixelkiln music` and `pixelkiln sfx` ([61689e4](https://github.com/gfargo/pixelkiln/commit/61689e4743082fe28350603be97341ddd8837b7c))

## [0.96.1](https://github.com/gfargo/pixelkiln/compare/v0.96.0...v0.96.1) (2026-11-09)


### Bug Fixes

* **edit:** refuse derived, external and mirror assets before writing anything ([18eb72c](https://github.com/gfargo/pixelkiln/commit/18eb72c92d727bcd85f35eb4b6c9e67437dcc15d))

# [0.96.0](https://github.com/gfargo/pixelkiln/compare/v0.95.0...v0.96.0) (2026-11-09)


### Features

* **cli:** record provenance, post-process steps and the raw original on imports ([5225b4d](https://github.com/gfargo/pixelkiln/commit/5225b4d5465d6991eee532c4dc88fb222fdc3874))

# [0.95.0](https://github.com/gfargo/pixelkiln/compare/v0.94.0...v0.95.0) (2026-11-09)


### Features

* **manifest:** derive and external asset kinds ([b90bb56](https://github.com/gfargo/pixelkiln/commit/b90bb56a2617f70268075eae25cb979430143249))

# [0.94.0](https://github.com/gfargo/pixelkiln/compare/v0.93.0...v0.94.0) (2026-11-09)


### Features

* **cli:** lenient plan/hash/doctor, --strict, and an install-version check ([2f18d92](https://github.com/gfargo/pixelkiln/commit/2f18d92d9cf92fc3023dc75c7c59067eacd4ca53))

# [0.93.0](https://github.com/gfargo/pixelkiln/compare/v0.92.3...v0.93.0) (2026-11-09)


### Features

* **cli:** offline adopt --local, hash command, quality --only, clearer manifest errors ([8cb0d5b](https://github.com/gfargo/pixelkiln/commit/8cb0d5b766a88760510670eb2e6b92b615a93f59)), closes [#288](https://github.com/gfargo/pixelkiln/issues/288) [#289](https://github.com/gfargo/pixelkiln/issues/289) [#292](https://github.com/gfargo/pixelkiln/issues/292) [#290](https://github.com/gfargo/pixelkiln/issues/290) [#291](https://github.com/gfargo/pixelkiln/issues/291) [#293](https://github.com/gfargo/pixelkiln/issues/293)

## [0.92.3](https://github.com/gfargo/pixelkiln/compare/v0.92.2...v0.92.3) (2026-11-05)


### Bug Fixes

* **pixellab:** calibrate pixminimax, interpolate, edit-animation and uiElement estimates from live runs ([6ece5e7](https://github.com/gfargo/pixelkiln/commit/6ece5e7f780866bf30d8a899635c999969c4a592))

## [0.92.2](https://github.com/gfargo/pixelkiln/compare/v0.92.1...v0.92.2) (2026-11-05)

## [0.92.1](https://github.com/gfargo/pixelkiln/compare/v0.92.0...v0.92.1) (2026-11-05)

# [0.92.0](https://github.com/gfargo/pixelkiln/compare/v0.91.2...v0.92.0) (2026-11-05)


### Features

* **pixellab:** send the style palette as target_palette to every wrapped tool that takes it ([b95e43e](https://github.com/gfargo/pixelkiln/commit/b95e43eb1f4bb21c365ae8f44ce9d94e5e85616e))
* **website:** add docs next-step footer and drop automated analytics events ([#280](https://github.com/gfargo/pixelkiln/issues/280)) ([e43a82d](https://github.com/gfargo/pixelkiln/commit/e43a82d2fdb30d8fcbcba0776435d7679f323441))

## [0.91.2](https://github.com/gfargo/pixelkiln/compare/v0.91.1...v0.91.2) (2026-10-31)


### Bug Fixes

* **manifest:** resolve a motion leader, mirror source, and style anchor outside --only ([d819bae](https://github.com/gfargo/pixelkiln/commit/d819bae25fd86e2d2f0a5870c65d51ac7830a94b))

## [0.91.1](https://github.com/gfargo/pixelkiln/compare/v0.91.0...v0.91.1) (2026-10-31)

# [0.91.0](https://github.com/gfargo/pixelkiln/compare/v0.90.0...v0.91.0) (2026-10-30)


### Features

* **characters:** share one motion across the directions of a sentence loop ([3f1ad4d](https://github.com/gfargo/pixelkiln/commit/3f1ad4da62d5701276a9b08ae6ee3382ab48365e))

# [0.90.0](https://github.com/gfargo/pixelkiln/compare/v0.89.6...v0.90.0) (2026-10-30)


### Bug Fixes

* **pixellab:** refuse an animate-skeleton revision with no description at plan time ([70955d2](https://github.com/gfargo/pixelkiln/commit/70955d2d866391bfe84446493d6c3a827c3d535e))


### Features

* **characters:** sentence-driven skeleton-v3 loops ([7ee9186](https://github.com/gfargo/pixelkiln/commit/7ee9186ad8268ff8a32658b04a9d8681bd0e3910))

## [0.89.6](https://github.com/gfargo/pixelkiln/compare/v0.89.5...v0.89.6) (2026-10-30)

## [0.89.5](https://github.com/gfargo/pixelkiln/compare/v0.89.4...v0.89.5) (2026-10-30)


### Bug Fixes

* **gallery:** start loops on a mode the base's engine can run ([772e228](https://github.com/gfargo/pixelkiln/commit/772e2284ec1752ede336397d4269076e08aec527))

## [0.89.4](https://github.com/gfargo/pixelkiln/compare/v0.89.3...v0.89.4) (2026-10-30)


### Bug Fixes

* **pick:** label each frame with its own size, not the manifest's ([ba9f882](https://github.com/gfargo/pixelkiln/commit/ba9f8828be74ad6806964588ca1ae7ef167cf545))
* **pixellab:** never record a dollar-shaped zero as a character's bill ([ed6427e](https://github.com/gfargo/pixelkiln/commit/ed6427e9c23c999c30ea39dc1741bd720d1e05b2))
* **pixellab:** refuse skeleton-v3 loops on standard characters, explain the 500 ([48f0f1d](https://github.com/gfargo/pixelkiln/commit/48f0f1dd21c54ca9172f9fcd44abf452012b26c1))

## [0.89.3](https://github.com/gfargo/pixelkiln/compare/v0.89.2...v0.89.3) (2026-10-16)

## [0.89.2](https://github.com/gfargo/pixelkiln/compare/v0.89.1...v0.89.2) (2026-10-16)


### Bug Fixes

* **pixellab:** mark terrain sets stale when settings outside specHash change ([41e938e](https://github.com/gfargo/pixelkiln/commit/41e938eff89d8e668e7893111e17459e0315d5c8))

## [0.89.1](https://github.com/gfargo/pixelkiln/compare/v0.89.0...v0.89.1) (2026-10-16)

# [0.89.0](https://github.com/gfargo/pixelkiln/compare/v0.88.0...v0.89.0) (2026-10-16)


### Features

* **pixellab:** connect terrain sets that share a terrain ([38d7796](https://github.com/gfargo/pixelkiln/commit/38d7796334ca8fbd40c936c587908578ad73ac93))
* **pixellab:** describe a vfx for PixelLab's paid VFX artist ([135ecc1](https://github.com/gfargo/pixelkiln/commit/135ecc1e2565f6927f821905773115708299fc7f))
* **pixellab:** generate sidescroller tilesets ([17035f5](https://github.com/gfargo/pixelkiln/commit/17035f585429dd990f9cfc02222b6a9146e370a7))
* **pixellab:** model Pro tileset shape controls and price terrain sets by mode ([3a9a821](https://github.com/gfargo/pixelkiln/commit/3a9a8215052a987a6525b9af2314e94bf73eae6a))
* **pixellab:** send the style palette to imagePro as a target palette ([f68a579](https://github.com/gfargo/pixelkiln/commit/f68a5798bec1bfd054857bd817b8174ef7afa110))
* **revision:** add a normal-map mode and command for PixelLab ([ae2d869](https://github.com/gfargo/pixelkiln/commit/ae2d8698349ccd6688b92db11c4b6cc3151ef4c5))

# [0.88.0](https://github.com/gfargo/pixelkiln/compare/v0.87.0...v0.88.0) (2026-10-11)


### Bug Fixes

* **pixellab:** apply vfx --fps as a recipe patch ([d2973fa](https://github.com/gfargo/pixelkiln/commit/d2973fa4f8d9bd9c1739cf898331f0bb9405c4a2))


### Features

* **pixellab:** add the vfx manifest generator ([c8ac015](https://github.com/gfargo/pixelkiln/commit/c8ac01573cb97259824dc6c68b72522af8ff33b2))
* **pixellab:** add vfx, PixelLab's VFX workbench over its MCP server ([7e0c6d1](https://github.com/gfargo/pixelkiln/commit/7e0c6d1532f41b11bef4fc90aaac90f92cfba0e3))

# [0.87.0](https://github.com/gfargo/pixelkiln/compare/v0.86.3...v0.87.0) (2026-10-09)


### Features

* **pixellab:** adopt PixelLab 0.4.128 Pro pricing and add pixelate (Image to Pixel Art Pro Flash) ([5d1f640](https://github.com/gfargo/pixelkiln/commit/5d1f64082517700a33cdeedb1fc8eeeec3cfc83e))

## [0.86.3](https://github.com/gfargo/pixelkiln/compare/v0.86.2...v0.86.3) (2026-10-06)


### Bug Fixes

* **review:** serve cached frame-set images over the review server instead of file:// URLs ([76ec3d5](https://github.com/gfargo/pixelkiln/commit/76ec3d5b687f44fe1d07d980f8b3c00b6d8abc7c))

## [0.86.2](https://github.com/gfargo/pixelkiln/compare/v0.86.1...v0.86.2) (2026-10-06)

## [0.86.1](https://github.com/gfargo/pixelkiln/compare/v0.86.0...v0.86.1) (2026-10-06)

# [0.86.0](https://github.com/gfargo/pixelkiln/compare/v0.85.0...v0.86.0) (2026-10-06)


### Features

* **manifest:** revise from an asset in another style with revision.fromStyle ([63b8ced](https://github.com/gfargo/pixelkiln/commit/63b8ced6ba933198760a8d04e118976becf14bbe))

# [0.85.0](https://github.com/gfargo/pixelkiln/compare/v0.84.0...v0.85.0) (2026-10-05)


### Features

* **scenario:** retry past the concurrency limit, fail non-PNG assets, drop the offline size table ([907c794](https://github.com/gfargo/pixelkiln/commit/907c7947384a482da5976742b50d1464c1184c3d))
* **scenario:** style images and image-to-image revisions as reference uploads ([d7a1f87](https://github.com/gfargo/pixelkiln/commit/d7a1f870ca5a3e3c684c745a618962cb66eb1efd))

# [0.84.0](https://github.com/gfargo/pixelkiln/compare/v0.83.0...v0.84.0) (2026-10-05)


### Bug Fixes

* **pixellab:** send the style's camera view with animate-skeleton ([ced9c96](https://github.com/gfargo/pixelkiln/commit/ced9c96c8e568550fc70f2f7d09db7d6b6fe6aad))


### Features

* **gallery:** paint an inpaint mask and pick an interpolate ending keyframe ([62029b8](https://github.com/gfargo/pixelkiln/commit/62029b834ca79b947673fec68aa95fd3b2b2ea6f))
* **revision:** add a remove-background mode for PixelLab ([e53cd56](https://github.com/gfargo/pixelkiln/commit/e53cd56a5d14dec0f980c6ad595490ce60fdee35))
* **revision:** animate-pixminimax caption fields, drift threshold, multiple-of-4 frames ([#244](https://github.com/gfargo/pixelkiln/issues/244)) ([3d52f5c](https://github.com/gfargo/pixelkiln/commit/3d52f5cfa2a51d98c0ac9cf448566b451bd556bd))

# [0.83.0](https://github.com/gfargo/pixelkiln/compare/v0.82.0...v0.83.0) (2026-10-04)


### Features

* **gallery:** create every mask-free PixelLab revision mode from the drawer ([#240](https://github.com/gfargo/pixelkiln/issues/240)) ([114e64a](https://github.com/gfargo/pixelkiln/commit/114e64a09a335661eaaeace0b129f16c1d86fe46))

# [0.82.0](https://github.com/gfargo/pixelkiln/compare/v0.81.0...v0.82.0) (2026-09-27)


### Features

* **gallery:** undo for manifest edits, and a studio that suggests templates and keeps drafts ([9a9440a](https://github.com/gfargo/pixelkiln/commit/9a9440a4f7eb86d158b53a19e394e9dbc72260b5))

# [0.81.0](https://github.com/gfargo/pixelkiln/compare/v0.80.0...v0.81.0) (2026-09-27)


### Bug Fixes

* **gallery:** keep a card's sprite box at its size before the card is first drawn ([91cd381](https://github.com/gfargo/pixelkiln/commit/91cd38171e906344ba70521e86739762431f4bff))


### Features

* **gallery:** one-row header with a View menu, tag filters, card sizes, and a shortcut sheet ([48c5ef2](https://github.com/gfargo/pixelkiln/commit/48c5ef2f1aeda017902aabd42f82825a274cc5ad)), closes [#forge](https://github.com/gfargo/pixelkiln/issues/forge)

# [0.80.0](https://github.com/gfargo/pixelkiln/compare/v0.79.0...v0.80.0) (2026-09-26)


### Features

* **gallery:** split the drawer's record into tabs ([482db47](https://github.com/gfargo/pixelkiln/commit/482db47170404f856e95f399a4c729c11d3b24d5))

# [0.79.0](https://github.com/gfargo/pixelkiln/compare/v0.78.0...v0.79.0) (2026-09-26)


### Features

* **gallery:** fill a loop's missing directions from the family view ([ca392dc](https://github.com/gfargo/pixelkiln/commit/ca392dc6cebbc059080162eb9d6b9091b03375d7))

# [0.78.0](https://github.com/gfargo/pixelkiln/compare/v0.77.0...v0.78.0) (2026-09-26)


### Features

* **gallery:** group the grid by family, and select several records to act on together ([75fd9df](https://github.com/gfargo/pixelkiln/commit/75fd9dfcd402a281d259e81a0598f342b3a7ca6e))
* **website:** enlarge kiln mark in OpenGraph card header ([#232](https://github.com/gfargo/pixelkiln/issues/232)) ([f52d4ef](https://github.com/gfargo/pixelkiln/commit/f52d4ef85b40de5231b0a52eebe4dc566cff79dc))

# [0.77.0](https://github.com/gfargo/pixelkiln/compare/v0.76.0...v0.77.0) (2026-09-26)


### Bug Fixes

* **website:** enlarge the kiln logo mark in the header ([cc49f91](https://github.com/gfargo/pixelkiln/commit/cc49f91c0c7819ff19343f92ce11915ea11c2816))
* **website:** fix blurry kiln mark by matching asset and display sizes ([65a237d](https://github.com/gfargo/pixelkiln/commit/65a237d677ca48aa6765b34e34992fd2b7ec0b08))
* **website:** flatten kiln mark to a true pixel-art palette ([277523d](https://github.com/gfargo/pixelkiln/commit/277523dc1f7720b5ba9a71a0a24c74a6c2bf845d))
* **website:** recenter kiln mark artwork within its canvas ([ce903d2](https://github.com/gfargo/pixelkiln/commit/ce903d2329d5708afefd8a81108aed993eae43ed))
* **website:** rename kiln mark asset to bust the stale CDN/browser cache ([b2637dc](https://github.com/gfargo/pixelkiln/commit/b2637dcec79942f25c921462356ad25ccca5b513))
* **website:** use the original artwork with normal image scaling ([440f35c](https://github.com/gfargo/pixelkiln/commit/440f35cbccdd3184f531335fee32ea7fbceb56a0))


### Features

* **gallery:** loops that play on the grid, a backdrop picker, a frame player, and job notifications ([957fd6f](https://github.com/gfargo/pixelkiln/commit/957fd6fc68b924e9b2dd1fe6783cec7cdfea1116))
* **website:** replace kiln logo mark and trim OG/meta description lengths ([97aad0e](https://github.com/gfargo/pixelkiln/commit/97aad0e86ca4724a1cc547be675c82c2611bbc71))
* **website:** swap in the full-detail kiln mark, size up in header/footer ([c763bfd](https://github.com/gfargo/pixelkiln/commit/c763bfdd1d835de179a106e0a29bd93698364ba3))

# [0.76.0](https://github.com/gfargo/pixelkiln/compare/v0.75.0...v0.76.0) (2026-09-26)


### Features

* **gallery:** price Pro Flash from PixelLab's live quote ([359dce7](https://github.com/gfargo/pixelkiln/commit/359dce7743628713d3d6237d65e21832d8c93658))

# [0.75.0](https://github.com/gfargo/pixelkiln/compare/v0.74.0...v0.75.0) (2026-09-26)


### Bug Fixes

* **gallery:** keep the family clock from indexing a frame before it started ([d1fc710](https://github.com/gfargo/pixelkiln/commit/d1fc710baaa688973f6e916df3a477dd2ba8f538))


### Features

* **gallery:** a family view with a turntable and a loop grid ([7c87992](https://github.com/gfargo/pixelkiln/commit/7c87992a4b37421e8e8e8f27f38479577d721df9))

# [0.74.0](https://github.com/gfargo/pixelkiln/compare/v0.73.0...v0.74.0) (2026-09-26)


### Features

* **gallery:** the character studio, and generation jobs that run in waves ([81d90f4](https://github.com/gfargo/pixelkiln/commit/81d90f4b283f1266f57f7d4dd04cf3b307e38e68))

# [0.73.0](https://github.com/gfargo/pixelkiln/compare/v0.72.0...v0.73.0) (2026-09-26)


### Features

* **gallery:** server side of the character studio: new styles, batches, pricing, uploads ([4302e52](https://github.com/gfargo/pixelkiln/commit/4302e52331cb91a5a06b18002143c85a9fa3d40f))

# [0.72.0](https://github.com/gfargo/pixelkiln/compare/v0.71.0...v0.72.0) (2026-09-26)


### Features

* **characters:** skeleton-v3 template loops ([f20d066](https://github.com/gfargo/pixelkiln/commit/f20d066b89d94ce346168eea6bacb0c8770224f2))

# [0.71.0](https://github.com/gfargo/pixelkiln/compare/v0.70.1...v0.71.0) (2026-09-26)


### Features

* **gallery:** drag-to-edit pose editor for skeleton animations ([3b5b739](https://github.com/gfargo/pixelkiln/commit/3b5b739ac0faaa9d7a2303438321d5fc09875495))

## [0.70.1](https://github.com/gfargo/pixelkiln/compare/v0.70.0...v0.70.1) (2026-09-26)


### Bug Fixes

* **gallery:** keep open forms across refreshes, add a page CSP, cap skeleton estimates ([a10b753](https://github.com/gfargo/pixelkiln/commit/a10b753afbb1474da7ecaabc376ba1d36cf056da))

# [0.70.0](https://github.com/gfargo/pixelkiln/compare/v0.69.0...v0.70.0) (2026-09-26)


### Features

* **gallery:** create skeleton animations and see their poses from the gallery ([c3b6de3](https://github.com/gfargo/pixelkiln/commit/c3b6de38f2761f514bb6e6025c1c084584cb4a9e))

# [0.69.0](https://github.com/gfargo/pixelkiln/compare/v0.68.1...v0.69.0) (2026-09-26)


### Features

* **skeleton:** usable estimate-skeleton output, joint validation, and skeleton-preview ([476b218](https://github.com/gfargo/pixelkiln/commit/476b218a03922e9c44367ff394433e43e04ec285))

## [0.68.1](https://github.com/gfargo/pixelkiln/compare/v0.68.0...v0.68.1) (2026-09-26)

# [0.68.0](https://github.com/gfargo/pixelkiln/compare/v0.67.0...v0.68.0) (2026-09-26)


### Features

* **map:** draw a map object into a scene, in its style ([#216](https://github.com/gfargo/pixelkiln/issues/216)) ([e1fc0a5](https://github.com/gfargo/pixelkiln/commit/e1fc0a55fe7f0aaf29edfdbebb3b10b738d88f99))

# [0.67.0](https://github.com/gfargo/pixelkiln/compare/v0.66.0...v0.67.0) (2026-09-26)


### Features

* **pixellab:** add animate-skeleton revision mode and estimate-skeleton ([bb2d1b5](https://github.com/gfargo/pixelkiln/commit/bb2d1b57337dce6eddae9f164758e86ce1b3b61d))

# [0.66.0](https://github.com/gfargo/pixelkiln/compare/v0.65.0...v0.66.0) (2026-09-26)


### Features

* **pixellab:** Pro Flash stills, edits, and owned-image reuse ([0623835](https://github.com/gfargo/pixelkiln/commit/0623835d650a32c1a2ea19959f95806afbee49e4)), closes [#145](https://github.com/gfargo/pixelkiln/issues/145) [#145](https://github.com/gfargo/pixelkiln/issues/145)

# [0.65.0](https://github.com/gfargo/pixelkiln/compare/v0.64.0...v0.65.0) (2026-09-26)


### Features

* **character:** a portrait asset from a base or state's south sprite ([#163](https://github.com/gfargo/pixelkiln/issues/163)) ([73f7c56](https://github.com/gfargo/pixelkiln/commit/73f7c566f9e7bc86f8baf741f3b61d6390800cac)), closes [#143](https://github.com/gfargo/pixelkiln/issues/143) [#143](https://github.com/gfargo/pixelkiln/issues/143) [#140](https://github.com/gfargo/pixelkiln/issues/140)
* **character:** outfit transfer onto a loop's frames ([#164](https://github.com/gfargo/pixelkiln/issues/164)) ([e1d05d2](https://github.com/gfargo/pixelkiln/commit/e1d05d226f34918f677a94a2c1cc254c72e918c6)), closes [#141](https://github.com/gfargo/pixelkiln/issues/141)

# [0.64.0](https://github.com/gfargo/pixelkiln/compare/v0.63.0...v0.64.0) (2026-09-26)


### Features

* **salvage:** salvage and purge characters ([e90175f](https://github.com/gfargo/pixelkiln/commit/e90175ffa885ba367c7c7d42ba3823ed70b8ce67)), closes [#142](https://github.com/gfargo/pixelkiln/issues/142)

# [0.63.0](https://github.com/gfargo/pixelkiln/compare/v0.62.0...v0.63.0) (2026-09-26)


### Features

* **manifest:** declare one loop for several directions ([da5e1b0](https://github.com/gfargo/pixelkiln/commit/da5e1b0254fa201a0b13fb2861c2b8d6101c41e1)), closes [#147](https://github.com/gfargo/pixelkiln/issues/147)

# [0.62.0](https://github.com/gfargo/pixelkiln/compare/v0.61.0...v0.62.0) (2026-09-26)


### Features

* **pixellab:** add unzoom and font commands ([60e380a](https://github.com/gfargo/pixelkiln/commit/60e380a6c1ee5162fe81404d6a5938e33039b214)), closes [#186](https://github.com/gfargo/pixelkiln/issues/186) [#191](https://github.com/gfargo/pixelkiln/issues/191)
* **pixellab:** revise whole sets, add interpolate/edit-animation and uiElement ([1609f77](https://github.com/gfargo/pixelkiln/commit/1609f7724fa1cee5e236447fb4d0a6cc9c9a59e0)), closes [#185](https://github.com/gfargo/pixelkiln/issues/185) [#186](https://github.com/gfargo/pixelkiln/issues/186) [#187](https://github.com/gfargo/pixelkiln/issues/187) [#188](https://github.com/gfargo/pixelkiln/issues/188) [#190](https://github.com/gfargo/pixelkiln/issues/190)

# [0.61.0](https://github.com/gfargo/pixelkiln/compare/v0.60.1...v0.61.0) (2026-09-26)


### Features

* **release:** force a release whenever skills/pixelkiln/ changes ([1c97e78](https://github.com/gfargo/pixelkiln/commit/1c97e7882c27de96ed7a52b2a221db90fe184d8c))

## [0.60.1](https://github.com/gfargo/pixelkiln/compare/v0.60.0...v0.60.1) (2026-09-26)


### Bug Fixes

* **ci:** drop NAMING.md from the check scripts' hardcoded lists ([1bcfdfe](https://github.com/gfargo/pixelkiln/commit/1bcfdfe1fb17104cb9e05d44eba05028e4b5127b))
* **website:** open external links in new tabs ([c223f38](https://github.com/gfargo/pixelkiln/commit/c223f3851bf27c33808ec3f3156bda0b019e4ef7))
* **website:** stop duplicating the OG image alt text ([c0dc6ec](https://github.com/gfargo/pixelkiln/commit/c0dc6ec259d22300e5a490bf58c49fc0bbbd8d85))

# [0.60.0](https://github.com/gfargo/pixelkiln/compare/v0.59.0...v0.60.0) (2026-09-23)


### Features

* **pixellab:** add uiAsset generator for UI panels ([e3f23ce](https://github.com/gfargo/pixelkiln/commit/e3f23ceb292b8053a92bc3cd2aeb835a6148a843))

# [0.59.0](https://github.com/gfargo/pixelkiln/compare/v0.58.0...v0.59.0) (2026-09-23)


### Features

* **gallery:** highlight a batch member's declared slot in pick review ([0ca8cae](https://github.com/gfargo/pixelkiln/commit/0ca8cae1806acf3bdfdf8ba8fe7de25fdeda54cc))
* **pixellab:** add 1dir batch generation (item_descriptions) ([3365603](https://github.com/gfargo/pixelkiln/commit/336560300f146718ce516ceaacfa7674da5f5da8))

# [0.58.0](https://github.com/gfargo/pixelkiln/compare/v0.57.0...v0.58.0) (2026-09-23)


### Features

* **pixellab:** add animate and animate-pixminimax revision modes ([8140940](https://github.com/gfargo/pixelkiln/commit/8140940554435506b0af934d734251ba57fb793b))

# [0.57.0](https://github.com/gfargo/pixelkiln/compare/v0.56.0...v0.57.0) (2026-09-23)


### Features

* **pixellab:** add reduce-colors and correct-pixelart revision modes ([d16bb5e](https://github.com/gfargo/pixelkiln/commit/d16bb5eb3014862c09e100770792ffc0d6d789b7))

# [0.56.0](https://github.com/gfargo/pixelkiln/compare/v0.55.0...v0.56.0) (2026-09-22)


### Features

* **gallery:** add "+ New state"/"+ New animation" to a character/objectPro family ([828dc4e](https://github.com/gfargo/pixelkiln/commit/828dc4e8eb20953a609cc341af8ae29ab57df871))

# [0.55.0](https://github.com/gfargo/pixelkiln/compare/v0.54.0...v0.55.0) (2026-09-22)


### Features

* **pixellab:** add objectPro generator for PixelLab's object entity ([16e9e26](https://github.com/gfargo/pixelkiln/commit/16e9e26cc3bdb10b2ad299e12e00e5b91423c90f)), closes [#198](https://github.com/gfargo/pixelkiln/issues/198)

# [0.54.0](https://github.com/gfargo/pixelkiln/compare/v0.53.4...v0.54.0) (2026-09-21)


### Features

* **pixellab:** add isometricTile generator for /create-isometric-tile ([#198](https://github.com/gfargo/pixelkiln/issues/198)) ([68631bb](https://github.com/gfargo/pixelkiln/commit/68631bb10cf09364d38f1c2c9b87bdb3facd506d))

## [0.53.4](https://github.com/gfargo/pixelkiln/compare/v0.53.3...v0.53.4) (2026-09-20)


### Bug Fixes

* **pixellab:** terrain-generator tiles are square, not isometric ([#196](https://github.com/gfargo/pixelkiln/issues/196)) ([fd44b11](https://github.com/gfargo/pixelkiln/commit/fd44b1149c75639464500cc08c06d3979c15b0f8))

## [0.53.3](https://github.com/gfargo/pixelkiln/compare/v0.53.2...v0.53.3) (2026-09-20)


### Bug Fixes

* **pixellab:** use Godot's isometric corner names for terrain peering bits ([5730d24](https://github.com/gfargo/pixelkiln/commit/5730d2499e7216c4a574b8b8fcca91316362ffc9))

## [0.53.2](https://github.com/gfargo/pixelkiln/compare/v0.53.1...v0.53.2) (2026-09-20)


### Bug Fixes

* **cli:** let export/pack select terrain-generator tileset entries ([08a1894](https://github.com/gfargo/pixelkiln/commit/08a18942cdacd47b7b345ab212a96c13cf668031))

## [0.53.1](https://github.com/gfargo/pixelkiln/compare/v0.53.0...v0.53.1) (2026-09-20)


### Bug Fixes

* **pixellab:** normalize the terrain generator's Wang corners for tileset export ([e4bafea](https://github.com/gfargo/pixelkiln/commit/e4bafea86f575bb5776648db6ebb127e15a46fe1))

# [0.53.0](https://github.com/gfargo/pixelkiln/compare/v0.52.0...v0.53.0) (2026-09-20)


### Features

* **gallery:** create image-to-image revisions from the drawer ([#182](https://github.com/gfargo/pixelkiln/issues/182)) ([77313b5](https://github.com/gfargo/pixelkiln/commit/77313b5d87705b77999970da9baed2837ecefae4))

# [0.52.0](https://github.com/gfargo/pixelkiln/compare/v0.51.0...v0.52.0) (2026-09-20)


### Features

* **pixellab:** add an imagePro generator wrapping /generate-image-v2 ([#181](https://github.com/gfargo/pixelkiln/issues/181)) ([332e7b5](https://github.com/gfargo/pixelkiln/commit/332e7b584e0bb09eecaf8386e7d3c5b980f672ba))

# [0.51.0](https://github.com/gfargo/pixelkiln/compare/v0.50.0...v0.51.0) (2026-09-20)


### Features

* **pixellab:** add a terrain generator wrapping /create-tileset ([#180](https://github.com/gfargo/pixelkiln/issues/180)) ([ed6af3d](https://github.com/gfargo/pixelkiln/commit/ed6af3db05b03195936b458a23e6f113e1e60412)), closes [#179](https://github.com/gfargo/pixelkiln/issues/179)

# [0.50.0](https://github.com/gfargo/pixelkiln/compare/v0.49.0...v0.50.0) (2026-09-20)


### Features

* **pixellab:** expose tiles-pro's shape and building-kit parameters ([#179](https://github.com/gfargo/pixelkiln/issues/179)) ([0c7dba9](https://github.com/gfargo/pixelkiln/commit/0c7dba99b0dbc47d7643fa85b81ee36a49a51f7c))

# [0.49.0](https://github.com/gfargo/pixelkiln/compare/v0.48.0...v0.49.0) (2026-09-19)


### Features

* **pixellab:** wire masked inpainting and whole-image editing into revision support ([#166](https://github.com/gfargo/pixelkiln/issues/166)) ([17b2ecc](https://github.com/gfargo/pixelkiln/commit/17b2ecc26de87485b75672a62ade6d4141c21fcb))

# [0.48.0](https://github.com/gfargo/pixelkiln/compare/v0.47.1...v0.48.0) (2026-09-17)


### Features

* **cost:** reconcile the submit-time estimate with what PixelLab billed ([#162](https://github.com/gfargo/pixelkiln/issues/162)) ([1bad693](https://github.com/gfargo/pixelkiln/commit/1bad69361ce949f60708639dfb18c931fafefc45)), closes [#143](https://github.com/gfargo/pixelkiln/issues/143)

## [0.47.1](https://github.com/gfargo/pixelkiln/compare/v0.47.0...v0.47.1) (2026-09-17)


### Bug Fixes

* **pack:** bottom-center a character style's frames of different sizes ([#160](https://github.com/gfargo/pixelkiln/issues/160)) ([82e99f4](https://github.com/gfargo/pixelkiln/commit/82e99f41eed3256bc004d82a7687d4877988b1d0)), closes [#146](https://github.com/gfargo/pixelkiln/issues/146)

# [0.47.0](https://github.com/gfargo/pixelkiln/compare/v0.46.1...v0.47.0) (2026-09-16)


### Bug Fixes

* **website:** drop the walk's resting pose from the loop and the robot strip's caption ([#154](https://github.com/gfargo/pixelkiln/issues/154)) ([96eb42a](https://github.com/gfargo/pixelkiln/commit/96eb42aa4f772ce1e58067b61046ddc1c0d94210))


### Features

* **gallery:** link a character to its page on pixellab.ai ([#159](https://github.com/gfargo/pixelkiln/issues/159)) ([36d29d7](https://github.com/gfargo/pixelkiln/commit/36d29d7a31c329cac5ec2a513fb5c317e99aaa73)), closes [#144](https://github.com/gfargo/pixelkiln/issues/144)
* **website:** four robot moves in a carousel ([#158](https://github.com/gfargo/pixelkiln/issues/158)) ([8bfb5e1](https://github.com/gfargo/pixelkiln/commit/8bfb5e15f622647076a5ef7030dea920bb2d84c4))
* **website:** long references render as a parent page with a page per section ([#151](https://github.com/gfargo/pixelkiln/issues/151)) ([a34180d](https://github.com/gfargo/pixelkiln/commit/a34180d53583d429aad7d3f5137b50eb288dd65c))
* **website:** one robot, turning, walking, and jumping ([#155](https://github.com/gfargo/pixelkiln/issues/155)) ([1811b3d](https://github.com/gfargo/pixelkiln/commit/1811b3da7f33ede8b2c5fa0b95f4e5be83ccb0b3))
* **website:** play the walk loop and the turning robot beside their strips ([#153](https://github.com/gfargo/pixelkiln/issues/153)) ([f956006](https://github.com/gfargo/pixelkiln/commit/f956006782295d39858f59096bc0084e94ed07c3))
* **website:** search the docs with ⌘K ([#149](https://github.com/gfargo/pixelkiln/issues/149)) ([9264e93](https://github.com/gfargo/pixelkiln/commit/9264e93f3b5e8794ffb735d9bafe47a36ae2b634))
* **website:** split the measured endpoints reference into a page per section ([#152](https://github.com/gfargo/pixelkiln/issues/152)) ([86ab8c0](https://github.com/gfargo/pixelkiln/commit/86ab8c06bc1526db8a73b1d280661501de99c88c))

## [0.46.1](https://github.com/gfargo/pixelkiln/compare/v0.46.0...v0.46.1) (2026-09-15)


### Bug Fixes

* **fetch:** cache the outgoing generation's bytes when replacing an asset ([#139](https://github.com/gfargo/pixelkiln/issues/139)) ([3e3e316](https://github.com/gfargo/pixelkiln/commit/3e3e3166925fb93e36be459a9f9a43f1f6a84ca6))

# [0.46.0](https://github.com/gfargo/pixelkiln/compare/v0.45.0...v0.46.0) (2026-09-15)


### Features

* **character:** pro-flash engine for bases ([#138](https://github.com/gfargo/pixelkiln/issues/138)) ([23b8914](https://github.com/gfargo/pixelkiln/commit/23b8914df6f9e08dbbb95c4e59530d42b1b17caa))

# [0.45.0](https://github.com/gfargo/pixelkiln/compare/v0.44.0...v0.45.0) (2026-09-15)


### Bug Fixes

* **editor:** ship the pk.26 editor build, which no longer reports the bridge as faulty ([#137](https://github.com/gfargo/pixelkiln/issues/137)) ([fba6074](https://github.com/gfargo/pixelkiln/commit/fba607492136fc661820bcd32d85b0f93e2ed055))
* **editor:** stop Pixelorama flagging the bridge as a faulty extension on every launch ([#135](https://github.com/gfargo/pixelkiln/issues/135)) ([523a01f](https://github.com/gfargo/pixelkiln/commit/523a01fedf9a10e6ed9718a8267aa72212e2e873))


### Features

* **character:** concept images and style anchors for pro bases ([#136](https://github.com/gfargo/pixelkiln/issues/136)) ([481f4fa](https://github.com/gfargo/pixelkiln/commit/481f4faf5848e570955beba5ad028c4d80173ce0))

# [0.44.0](https://github.com/gfargo/pixelkiln/compare/v0.43.0...v0.44.0) (2026-09-15)


### Features

* **character:** pose frames, subject, style hints, prompt enhancement, and palette for loops ([#134](https://github.com/gfargo/pixelkiln/issues/134)) ([1ae3086](https://github.com/gfargo/pixelkiln/commit/1ae3086b33a7c48ef8583af99f93063b527cdb2a))

# [0.43.0](https://github.com/gfargo/pixelkiln/compare/v0.42.0...v0.43.0) (2026-09-15)


### Features

* **character:** proportions, guidance, isometric, and reference sprites for bases ([#133](https://github.com/gfargo/pixelkiln/issues/133)) ([42062ee](https://github.com/gfargo/pixelkiln/commit/42062ee3d991da5c1629dee9e01251ee9da3b598))

# [0.42.0](https://github.com/gfargo/pixelkiln/compare/v0.41.0...v0.42.0) (2026-09-15)


### Features

* **manifest:** mirror assets flip a loop to face the other way for free ([#131](https://github.com/gfargo/pixelkiln/issues/131)) ([cba0ced](https://github.com/gfargo/pixelkiln/commit/cba0ced56e136339a3076d57b08dadb1f7e4f5a9))

# [0.41.0](https://github.com/gfargo/pixelkiln/compare/v0.40.0...v0.41.0) (2026-09-15)


### Features

* **fetch:** re-resolve character URLs on --refresh ([#130](https://github.com/gfargo/pixelkiln/issues/130)) ([c2eaa01](https://github.com/gfargo/pixelkiln/commit/c2eaa01f4bcca44d8523a8af6df446f68ebb15b5))
* **gallery:** show character families ([#129](https://github.com/gfargo/pixelkiln/issues/129)) ([1cea753](https://github.com/gfargo/pixelkiln/commit/1cea753a23cb82bd6d0b9b8d2f644abdcfd5b2c7))

# [0.40.0](https://github.com/gfargo/pixelkiln/compare/v0.39.0...v0.40.0) (2026-09-15)


### Features

* **adopt:** bring existing account characters under the manifest ([#127](https://github.com/gfargo/pixelkiln/issues/127)) ([ee2f130](https://github.com/gfargo/pixelkiln/commit/ee2f1300acde4b73bfa4bfbc40d8a7b8c1d69ce4))
* **gen:** run dependency waves in one invocation under one budget ([#126](https://github.com/gfargo/pixelkiln/issues/126)) ([83f13ba](https://github.com/gfargo/pixelkiln/commit/83f13bad511c47c10cc9b999f008effd7777d67c))

# [0.39.0](https://github.com/gfargo/pixelkiln/compare/v0.38.0...v0.39.0) (2026-09-15)


### Features

* **pixellab:** character generator with bases, states, and animations as managed assets ([#125](https://github.com/gfargo/pixelkiln/issues/125)) ([1213094](https://github.com/gfargo/pixelkiln/commit/121309462dd3dd70042d52ea15f4108f088d3ebc)), closes [#124](https://github.com/gfargo/pixelkiln/issues/124)

# [0.38.0](https://github.com/gfargo/pixelkiln/compare/v0.37.0...v0.38.0) (2026-09-14)


### Features

* **pack:** Aseprite sheet JSON and Godot SpriteFrames from pack and mount ([#120](https://github.com/gfargo/pixelkiln/issues/120)) ([995a5e0](https://github.com/gfargo/pixelkiln/commit/995a5e011a28bec0c7abbe54f47c76e87222f7e8))

# [0.37.0](https://github.com/gfargo/pixelkiln/compare/v0.36.0...v0.37.0) (2026-09-14)


### Features

* **palette:** enforcePalette snaps downloaded art to the style's palette and records it ([#119](https://github.com/gfargo/pixelkiln/issues/119)) ([096fbce](https://github.com/gfargo/pixelkiln/commit/096fbceb91dea7603599ce3644addc5ba13846aa))

# [0.36.0](https://github.com/gfargo/pixelkiln/compare/v0.35.0...v0.36.0) (2026-09-14)


### Features

* **errors:** a small error taxonomy with codes, and CLI exit codes that follow it ([#116](https://github.com/gfargo/pixelkiln/issues/116)) ([d1cdc6e](https://github.com/gfargo/pixelkiln/commit/d1cdc6e088af417d8a8310ca905475be96ac8ae2))

# [0.35.0](https://github.com/gfargo/pixelkiln/compare/v0.34.1...v0.35.0) (2026-09-14)


### Features

* **library:** openProject opens a manifest, its specs, lock, and env in one call ([#115](https://github.com/gfargo/pixelkiln/issues/115)) ([6d46157](https://github.com/gfargo/pixelkiln/commit/6d46157f1419bc25403e086627c9468d504f6a2a))

## [0.34.1](https://github.com/gfargo/pixelkiln/compare/v0.34.0...v0.34.1) (2026-09-14)


### Bug Fixes

* **providers:** share one retry policy across adapters and open the browser on every platform ([#112](https://github.com/gfargo/pixelkiln/issues/112)) ([71b0d52](https://github.com/gfargo/pixelkiln/commit/71b0d5211696b080f18fa3738c582a87b0f5d380))

# [0.34.0](https://github.com/gfargo/pixelkiln/compare/v0.33.0...v0.34.0) (2026-09-13)


### Features

* keep replaced generations in the lockfile and restore them for free ([#110](https://github.com/gfargo/pixelkiln/issues/110)) ([f394acb](https://github.com/gfargo/pixelkiln/commit/f394acbf001dcba62fb87577920a7bcbd14caabe))

# [0.33.0](https://github.com/gfargo/pixelkiln/compare/v0.32.1...v0.33.0) (2026-09-13)


### Features

* **gallery:** show a record and its card what a job is doing to it ([#109](https://github.com/gfargo/pixelkiln/issues/109)) ([61df4d7](https://github.com/gfargo/pixelkiln/commit/61df4d7f23a712c3d4cd50f8a640aa7f2463574e))

## [0.32.1](https://github.com/gfargo/pixelkiln/compare/v0.32.0...v0.32.1) (2026-09-13)


### Bug Fixes

* **pixellab:** link objects to /create-object and tile sets to /maps/tiles ([#108](https://github.com/gfargo/pixelkiln/issues/108)) ([a3245cb](https://github.com/gfargo/pixelkiln/commit/a3245cb35116f956213b2c7741dcc34c9a8e003a))

# [0.32.0](https://github.com/gfargo/pixelkiln/compare/v0.31.0...v0.32.0) (2026-09-12)


### Bug Fixes

* **gallery:** say which flags unlock editing and generation on a read-only page ([#106](https://github.com/gfargo/pixelkiln/issues/106)) ([8efae32](https://github.com/gfargo/pixelkiln/commit/8efae32113d9e36c8e07d2090866e75907246bda))


### Features

* **gallery:** restore or regenerate orphaned and untracked records ([#107](https://github.com/gfargo/pixelkiln/issues/107)) ([c98776d](https://github.com/gfargo/pixelkiln/commit/c98776d3266cef39a522c48d3f2b85a33670ad53))

# [0.31.0](https://github.com/gfargo/pixelkiln/compare/v0.30.0...v0.31.0) (2026-09-12)


### Features

* **editor:** compare-with-generated reference layer in the bridge (protocol 4) ([#104](https://github.com/gfargo/pixelkiln/issues/104)) ([a35b309](https://github.com/gfargo/pixelkiln/commit/a35b3094547dda43f7c2ad7a3175d41d9ecb9f6c))
* **gallery:** show the generated art through an edit as a reference layer ([#105](https://github.com/gfargo/pixelkiln/issues/105)) ([8ab70ab](https://github.com/gfargo/pixelkiln/commit/8ab70ab73c020a354f23b748106c10bcc6e84ae9))

# [0.30.0](https://github.com/gfargo/pixelkiln/compare/v0.29.0...v0.30.0) (2026-09-12)


### Features

* **gallery:** hand-edit tile sets and other PNG sets per member ([#102](https://github.com/gfargo/pixelkiln/issues/102)) ([bd46d0d](https://github.com/gfargo/pixelkiln/commit/bd46d0d341cc7cb38a7db7431a6c29972593f15e))

# [0.29.0](https://github.com/gfargo/pixelkiln/compare/v0.28.0...v0.29.0) (2026-09-12)


### Features

* **editor:** open and save ordered frame sets in the bridge (protocol 3) ([#100](https://github.com/gfargo/pixelkiln/issues/100)) ([1312e17](https://github.com/gfargo/pixelkiln/commit/1312e17fd6c02e789799c9840e1d445b88a0803e))
* **gallery:** edit ComfyUI frame sets as Pixelorama frames ([#101](https://github.com/gfargo/pixelkiln/issues/101)) ([c668b66](https://github.com/gfargo/pixelkiln/commit/c668b66ea9487cf1ded03a043df95b8a3b3a2e71))

# [0.28.0](https://github.com/gfargo/pixelkiln/compare/v0.27.0...v0.28.0) (2026-09-12)


### Features

* **editor:** reopen the layered .pxo in the bridge (protocol 2) ([#98](https://github.com/gfargo/pixelkiln/issues/98)) ([ce058cb](https://github.com/gfargo/pixelkiln/commit/ce058cb45db53d6234ace0ce73f4fa160c9bbe2a))
* **gallery:** reopen a browser edit from its layered .pxo ([#99](https://github.com/gfargo/pixelkiln/issues/99)) ([2334989](https://github.com/gfargo/pixelkiln/commit/233498929395c340f86dbb080fbf7696b3693341))

# [0.27.0](https://github.com/gfargo/pixelkiln/compare/v0.26.0...v0.27.0) (2026-09-12)


### Features

* **editor:** install and serve the pinned Pixelorama build from the gallery ([#96](https://github.com/gfargo/pixelkiln/issues/96)) ([65773b4](https://github.com/gfargo/pixelkiln/commit/65773b40d6b12d9322d7cc0cae27f3b79dde43bd))
* **gallery:** edit sprites in the browser and save them back as hand edits ([#97](https://github.com/gfargo/pixelkiln/issues/97)) ([9518103](https://github.com/gfargo/pixelkiln/commit/951810307b2102c07914ccf56e7e75ae73690dfa))

# [0.26.0](https://github.com/gfargo/pixelkiln/compare/v0.25.0...v0.26.0) (2026-09-12)


### Features

* **editor:** Pixelorama host bridge, build pipeline, and smoke test ([#95](https://github.com/gfargo/pixelkiln/issues/95)) ([31c0cbb](https://github.com/gfargo/pixelkiln/commit/31c0cbbe26b1c809a90eb446d6cd34e99fc29fd3))

# [0.25.0](https://github.com/gfargo/pixelkiln/compare/v0.24.0...v0.25.0) (2026-09-12)


### Bug Fixes

* wait for the editor-launch marker to have content ([#93](https://github.com/gfargo/pixelkiln/issues/93)) ([f356619](https://github.com/gfargo/pixelkiln/commit/f35661991d5b448794dc29093799beb86db895d5))


### Features

* pull objects edited in PixelLab's editor back with fetch --refresh ([#92](https://github.com/gfargo/pixelkiln/issues/92)) ([db73256](https://github.com/gfargo/pixelkiln/commit/db73256fdb962de4cacffa3944907eb0909c75d0))

# [0.24.0](https://github.com/gfargo/pixelkiln/compare/v0.23.0...v0.24.0) (2026-09-11)


### Features

* hand-edit generated art in your own editor without touching the record ([#91](https://github.com/gfargo/pixelkiln/issues/91)) ([f8ededc](https://github.com/gfargo/pixelkiln/commit/f8ededc659a94ed4fa7e8ca1596f46a3631f6cd7))

# [0.23.0](https://github.com/gfargo/pixelkiln/compare/v0.22.0...v0.23.0) (2026-09-11)


### Features

* **gallery:** edit a style's view and background removal ([#90](https://github.com/gfargo/pixelkiln/issues/90)) ([79b0956](https://github.com/gfargo/pixelkiln/commit/79b09567602a4b16bc5c2aa48dacb696619e20b0))

# [0.22.0](https://github.com/gfargo/pixelkiln/compare/v0.21.0...v0.22.0) (2026-09-11)


### Features

* **gallery:** edit a style's prefix, suffix, and palette with the blast radius shown ([#89](https://github.com/gfargo/pixelkiln/issues/89)) ([0799db5](https://github.com/gfargo/pixelkiln/commit/0799db5557285eeb0659111969bf67a03e908f49))

# [0.21.0](https://github.com/gfargo/pixelkiln/compare/v0.20.2...v0.21.0) (2026-09-11)


### Features

* add read-only gallery of every generation ([#83](https://github.com/gfargo/pixelkiln/issues/83)) ([322b9f0](https://github.com/gfargo/pixelkiln/commit/322b9f03ded73c655a1d68a611ea828796ff860e))
* **gallery:** compare records side by side; show current art in review ([#87](https://github.com/gfargo/pixelkiln/issues/87)) ([b6179ce](https://github.com/gfargo/pixelkiln/commit/b6179ce7d5254b0d69ea76d3ad57b3931923af66))
* **gallery:** edit manifest intent from the page with --edit ([#85](https://github.com/gfargo/pixelkiln/issues/85)) ([339b475](https://github.com/gfargo/pixelkiln/commit/339b475dfbba536de6630baae1eae34c536e9ff7))
* **gallery:** generate, resume, and review from the page with --budget ([#86](https://github.com/gfargo/pixelkiln/issues/86)) ([b87360f](https://github.com/gfargo/pixelkiln/commit/b87360f6f677de81a04fbf11e801db7038fa85f7))
* **gallery:** show every workspace project with --workspace ([#88](https://github.com/gfargo/pixelkiln/issues/88)) ([9e47f63](https://github.com/gfargo/pixelkiln/commit/9e47f63765eab9ab2e077e1a49e4a7f5d24825e5))

## [0.20.2](https://github.com/gfargo/pixelkiln/compare/v0.20.1...v0.20.2) (2026-09-07)


### Bug Fixes

* checkpoint ComfyUI frame submissions ([#82](https://github.com/gfargo/pixelkiln/issues/82)) ([0df12da](https://github.com/gfargo/pixelkiln/commit/0df12da6ebf6861c218b01ac93af0159890c6695))

## [0.20.1](https://github.com/gfargo/pixelkiln/compare/v0.20.0...v0.20.1) (2026-09-06)


### Bug Fixes

* tighten provider docs and frame review ([#81](https://github.com/gfargo/pixelkiln/issues/81)) ([554e9cf](https://github.com/gfargo/pixelkiln/commit/554e9cfd9fd7201b39693c64b7c907ec905db6cd))

# [0.20.0](https://github.com/gfargo/pixelkiln/compare/v0.19.0...v0.20.0) (2026-09-06)


### Features

* add safe style inheritance ([#77](https://github.com/gfargo/pixelkiln/issues/77)) ([c71dae7](https://github.com/gfargo/pixelkiln/commit/c71dae729fb30f9fad93440be1cf84bb579d45e9))

# [0.19.0](https://github.com/gfargo/pixelkiln/compare/v0.18.0...v0.19.0) (2026-09-06)


### Features

* add atomic ComfyUI frame sets ([#78](https://github.com/gfargo/pixelkiln/issues/78)) ([c749192](https://github.com/gfargo/pixelkiln/commit/c749192a4d3bdda84b1e6cbb138c88cab29884d9))

# [0.18.0](https://github.com/gfargo/pixelkiln/compare/v0.17.0...v0.18.0) (2026-09-06)


### Features

* support per-asset ComfyUI inputs ([#76](https://github.com/gfargo/pixelkiln/issues/76)) ([9c2da4b](https://github.com/gfargo/pixelkiln/commit/9c2da4be796acbc48c1bd58bb7f22f33f43dd6e3))

# [0.17.0](https://github.com/gfargo/pixelkiln/compare/v0.16.0...v0.17.0) (2026-09-06)


### Features

* make generation workflows safely resumable ([#75](https://github.com/gfargo/pixelkiln/issues/75)) ([23f4be5](https://github.com/gfargo/pixelkiln/commit/23f4be59ec50f25c1efd82e4e8fcfe91c67830fc))

# [0.16.0](https://github.com/gfargo/pixelkiln/compare/v0.15.0...v0.16.0) (2026-09-05)


### Features

* add controlled asset revisions ([#71](https://github.com/gfargo/pixelkiln/issues/71)) ([54181f0](https://github.com/gfargo/pixelkiln/commit/54181f0fa8b9f172e14b6a958949b57f8a00bade))

# [0.15.0](https://github.com/gfargo/pixelkiln/compare/v0.14.0...v0.15.0) (2026-09-05)


### Features

* add manifest-native quality profiles ([#66](https://github.com/gfargo/pixelkiln/issues/66)) ([5ed5a3b](https://github.com/gfargo/pixelkiln/commit/5ed5a3b8f103de734f82476703ab58f9c5faa78c))

# [0.14.0](https://github.com/gfargo/pixelkiln/compare/v0.13.0...v0.14.0) (2026-09-05)


### Features

* add Scenario provider ([#64](https://github.com/gfargo/pixelkiln/issues/64)) ([bdd9f4e](https://github.com/gfargo/pixelkiln/commit/bdd9f4e37fcea0cad2206095c3e5d1f9286d0785))

# [0.13.0](https://github.com/gfargo/pixelkiln/compare/v0.12.1...v0.13.0) (2026-09-05)


### Features

* support per-style mixed providers ([#63](https://github.com/gfargo/pixelkiln/issues/63)) ([c08b0c6](https://github.com/gfargo/pixelkiln/commit/c08b0c632407ded5c237ef196713ddc3bb20d163))

## [0.12.1](https://github.com/gfargo/pixelkiln/compare/v0.12.0...v0.12.1) (2026-09-04)


### Bug Fixes

* keep signed provider URLs out of lockfiles ([#61](https://github.com/gfargo/pixelkiln/issues/61)) ([c810eb6](https://github.com/gfargo/pixelkiln/commit/c810eb635561b31b13739947624c190a64722a3e))

# [0.12.0](https://github.com/gfargo/pixelkiln/compare/v0.11.0...v0.12.0) (2026-09-04)


### Features

* add versioned recipes and image quality regression gates ([#60](https://github.com/gfargo/pixelkiln/issues/60)) ([831f1ed](https://github.com/gfargo/pixelkiln/commit/831f1ed586878bdecd36c1ac2ab31056068998d6))

# [0.11.0](https://github.com/gfargo/pixelkiln/compare/v0.10.0...v0.11.0) (2026-09-04)


### Features

* add provider-neutral pixel refinement ([#58](https://github.com/gfargo/pixelkiln/issues/58)) ([9d25aac](https://github.com/gfargo/pixelkiln/commit/9d25aac113201e0e7fd7a0b244eef4e206e14fa8))

# [0.10.0](https://github.com/gfargo/pixelkiln/compare/v0.9.0...v0.10.0) (2026-09-04)


### Features

* require supported Node.js LTS releases ([#57](https://github.com/gfargo/pixelkiln/issues/57)) ([7babb34](https://github.com/gfargo/pixelkiln/commit/7babb34585a65dbcb2851485cebdcf5d44635f7e))

# [0.9.0](https://github.com/gfargo/pixelkiln/compare/v0.8.0...v0.9.0) (2026-09-04)


### Features

* benchmark native-grid recovery for ComfyUI ([#55](https://github.com/gfargo/pixelkiln/issues/55)) ([84c3864](https://github.com/gfargo/pixelkiln/commit/84c3864ee0939a4c0051bfa404453155f494abe4)), closes [hi#resolution](https://github.com/hi/issues/resolution)

# [0.8.0](https://github.com/gfargo/pixelkiln/compare/v0.7.0...v0.8.0) (2026-09-03)


### Features

* refine ComfyUI pixel art outputs ([#54](https://github.com/gfargo/pixelkiln/issues/54)) ([e2b9bee](https://github.com/gfargo/pixelkiln/commit/e2b9beeb3bd537eb24d98439199bd60e13ffc715))

# [0.7.0](https://github.com/gfargo/pixelkiln/compare/v0.6.0...v0.7.0) (2026-09-03)


### Features

* add self-hosted ComfyUI provider ([2839a8f](https://github.com/gfargo/pixelkiln/commit/2839a8f234a8c970648070d422776071256b6cd6))

# [0.6.0](https://github.com/gfargo/pixelkiln/compare/v0.5.0...v0.6.0) (2026-09-03)


### Features

* expand provider benchmark and roadmap ([#51](https://github.com/gfargo/pixelkiln/issues/51)) ([6c6bab1](https://github.com/gfargo/pixelkiln/commit/6c6bab1a5474cd2b4ef928a0cc38ec6aef1f595b))

# [0.5.0](https://github.com/gfargo/pixelkiln/compare/v0.4.1...v0.5.0) (2026-09-03)


### Features

* strengthen releases and provider guidance ([#50](https://github.com/gfargo/pixelkiln/issues/50)) ([c005d2d](https://github.com/gfargo/pixelkiln/commit/c005d2da5a439411da62e7be2dd102a60da03eb2))

## [0.4.1](https://github.com/gfargo/pixelkiln/compare/v0.4.0...v0.4.1) (2026-09-02)


### Bug Fixes

* preserve published CLI mapping ([#48](https://github.com/gfargo/pixelkiln/issues/48)) ([31e9f64](https://github.com/gfargo/pixelkiln/commit/31e9f646bae0c1447c4b2d5e8d225e2ce6108cad))

# [0.4.0](https://github.com/gfargo/pixelkiln/compare/v0.3.0...v0.4.0) (2026-09-02)


### Features

* add multi-provider image generation ([#47](https://github.com/gfargo/pixelkiln/issues/47)) ([6f0ccc2](https://github.com/gfargo/pixelkiln/commit/6f0ccc22dc11d2d29c38ac91e7183a9119e501cb))
* **website:** refresh workflow sprites and spacing ([#45](https://github.com/gfargo/pixelkiln/issues/45)) ([282578a](https://github.com/gfargo/pixelkiln/commit/282578a0ed4c7a151eef561a959ac01c44b6fceb))

# [0.3.0](https://github.com/gfargo/pixelkiln/compare/v0.2.0...v0.3.0) (2026-08-30)


### Features

* add cross-project workspace catalog and safe account-wide claims ([#44](https://github.com/gfargo/pixelkiln/issues/44)) ([96fbd5a](https://github.com/gfargo/pixelkiln/commit/96fbd5a9de9a929bc32446d569b30a75c22b4839)), closes [gfargo/pixelkiln#21](https://github.com/gfargo/pixelkiln/issues/21)
* **website:** add Vercel Analytics and custom event tracking ([#42](https://github.com/gfargo/pixelkiln/issues/42)) ([8ec824a](https://github.com/gfargo/pixelkiln/commit/8ec824a32276b839b40f247e085f4a62534baeb6))

# [0.2.0](https://github.com/gfargo/pixelkiln/compare/v0.1.0...v0.2.0) (2026-08-29)


### Features

* add custom PixelKiln favicon ([#36](https://github.com/gfargo/pixelkiln/issues/36)) ([2b75fae](https://github.com/gfargo/pixelkiln/commit/2b75faea9e7784ffbc359ccbb7a2837038871a31))
* redesign Open Graph image ([#39](https://github.com/gfargo/pixelkiln/issues/39)) ([481caa1](https://github.com/gfargo/pixelkiln/commit/481caa1f9e5c4c87542444db33b76e45b9b26910))

# 0.1.0 (2026-08-29)


### Bug Fixes

* accept standard PNG color modes ([07c226b](https://github.com/gfargo/pixelkiln/commit/07c226bcf9488501f9c585fdeada579c720258e1))
* actually load .env files, as the error message always claimed ([d864f32](https://github.com/gfargo/pixelkiln/commit/d864f3274510c4981973e72a05b26ae9d0b225ad))
* do not write off a map object whose record expired ([0e04a34](https://github.com/gfargo/pixelkiln/commit/0e04a34489531381f0afe6e137d182d64b34b95e))
* make lock output paths portable ([1919e1c](https://github.com/gfargo/pixelkiln/commit/1919e1c10ee57dbe1f76c0884890c437d8d80240))
* make provider cost accounting unit-aware ([c87ef11](https://github.com/gfargo/pixelkiln/commit/c87ef11e648d1d1d8a4768500e1eeae0495a1291))
* map objects cost 1 generation, not 20-40 ([cc1df93](https://github.com/gfargo/pixelkiln/commit/cc1df93432ed54ff81f1d0b384a6a46fceaab289))
* protect manually edited artifacts ([44bffe3](https://github.com/gfargo/pixelkiln/commit/44bffe33485b6f791e09bf2ec14ec8b9f9ab43a9))
* re-baseline salvage imports so they do not report stale ([e6e3cdf](https://github.com/gfargo/pixelkiln/commit/e6e3cdf424e47eb9eed0b7881e6ffc898183ff13))
* recover interrupted artifact transactions ([95bfc58](https://github.com/gfargo/pixelkiln/commit/95bfc58deea3136253fd574190ffa2cf3670e582))
* refine workflow spacing and sprite scale ([2777c41](https://github.com/gfargo/pixelkiln/commit/2777c416a9a120ccbd77fc44eff59f45aed51355))
* replace broken review showcase capture ([cea5cad](https://github.com/gfargo/pixelkiln/commit/cea5cad77f73edbda8577aff83d9e361b4c8edbb))
* stop plan reporting work that cannot or need not be generated ([#33](https://github.com/gfargo/pixelkiln/issues/33)) ([61ac1fb](https://github.com/gfargo/pixelkiln/commit/61ac1fb63743d3b1926a822e441d222f96378015))
* validate PNGs before recording recovery data ([ee14d65](https://github.com/gfargo/pixelkiln/commit/ee14d65722e9b468b0fa93b9250d88e5257287db))
* **cache:** stop the hash cache from colliding with a custom-named lockfile ([8a5b4f2](https://github.com/gfargo/pixelkiln/commit/8a5b4f20ba9b3540fb6740507ea334b45694d99d))
* **cli:** accumulate repeated list flags instead of keeping one ([7537be0](https://github.com/gfargo/pixelkiln/commit/7537be0ed3339ac33a126cc69792d201fc8b0ea3))
* **pack:** --inputs required a manifest it never used, and other gaps found by actually running it ([86b7e2c](https://github.com/gfargo/pixelkiln/commit/86b7e2ccd637369b04f95c341f8e80e2d6e9df64))
* **salvage:** manifest-write bug and cross-project mislabeling found by actually running it ([0f91ead](https://github.com/gfargo/pixelkiln/commit/0f91eadd58b13acb707f23e28d5b5b43b505419b))

### Features

* add audit gates and output-aware packing ([4478005](https://github.com/gfargo/pixelkiln/commit/4478005afcd8410bc3826b07a6811af454fb4237))
* add cache integrity and pruning tools ([b508d2d](https://github.com/gfargo/pixelkiln/commit/b508d2de94ff7da8f0389121783b49988853a98e))
* add project diagnostics and durable recovery ([#7](https://github.com/gfargo/pixelkiln/issues/7)) ([7db4c95](https://github.com/gfargo/pixelkiln/commit/7db4c95bef70909c2cb46c5f90d7ab1075df1736))
* add provider showcase and agent skill ([b0fc0a4](https://github.com/gfargo/pixelkiln/commit/b0fc0a486b1d7d6364b46e3c828b5e6910538df9))
* add prune, so doctor's lock-outputs error has a remedy ([#35](https://github.com/gfargo/pixelkiln/issues/35)) ([15c8481](https://github.com/gfargo/pixelkiln/commit/15c8481e258b9d19d1f1e1d96632a270a0f43fec))
* add release automation and harden package ([d5a931a](https://github.com/gfargo/pixelkiln/commit/d5a931a9f452fd7a1c5d2168f7432f6f5de4c5a6))
* audit — measure style consistency instead of eyeballing it ([e12b1b0](https://github.com/gfargo/pixelkiln/commit/e12b1b08c9d4bba8865441baaa5a1a397f5f0a96))
* export engine-ready tilesets ([3c168c3](https://github.com/gfargo/pixelkiln/commit/3c168c31b4e858df119dbd8c67d0f39c643bad24))
* launch PixelKiln website ([889f42a](https://github.com/gfargo/pixelkiln/commit/889f42a56de490d65ed267f4842036c6fba91418))
* make generation recovery lossless ([#6](https://github.com/gfargo/pixelkiln/issues/6)) ([4b14567](https://github.com/gfargo/pixelkiln/commit/4b14567df9547bd20c7c501e04308a4f17b7bc21))
* make output consumers structural-set aware ([44e922e](https://github.com/gfargo/pixelkiln/commit/44e922e4a1194d9b62461d58e8728cf18f099e3a))
* manifest-driven pixel art generation with provenance tracking ([4555b12](https://github.com/gfargo/pixelkiln/commit/4555b12e21a405b1da8308547466e56473f69ba8))
* pixflux generator with forced palettes ([c3916dc](https://github.com/gfargo/pixelkiln/commit/c3916dc0f20608d3e33f137dd89406e57ccc7076))
* preserve provider tile metadata ([a31c9c8](https://github.com/gfargo/pixelkiln/commit/a31c9c885c47cbba4a9f01fc187ea3d436695539))
* promptByStyle — per-style subject wording ([de39d0d](https://github.com/gfargo/pixelkiln/commit/de39d0d03602b18e79ad1be496c007db2281d4de))
* provider seam and lock v2 (outputs[]) ([dfb069a](https://github.com/gfargo/pixelkiln/commit/dfb069aaa20302644d8816c7d56ec3bf325b95a2))
* record derived artifact provenance ([120ee49](https://github.com/gfargo/pixelkiln/commit/120ee49f8f762d609730f141bc34ffcfc5ab1460))
* rename to pixelkiln, add init/adopt onboarding, untracked state ([f2bf2dc](https://github.com/gfargo/pixelkiln/commit/f2bf2dcc771709d8e52eb7c9d62ec89e9f2d2305))
* salvage — recover unclaimed account work instead of deleting it ([5f241c4](https://github.com/gfargo/pixelkiln/commit/5f241c4e68ec1d6cdde826721198fb7722915d10))
* scale candidate review and improve onboarding docs ([a71edd9](https://github.com/gfargo/pixelkiln/commit/a71edd9f73bece5cec7d579aa9fc89e02e6d8c88))
* strict arg parsing, retries, tests, and OSS scaffolding ([ed6e82a](https://github.com/gfargo/pixelkiln/commit/ed6e82aa887705ebbe36ee4067e32d682432dc31))
* **mount:** let an asset name the file that goes on the sheet ([#8](https://github.com/gfargo/pixelkiln/issues/8)) ([0cc1611](https://github.com/gfargo/pixelkiln/commit/0cc1611c1b10ca2a8358d2d6cd85fa56db8cca23))
* **mount:** place sprites at declared cells of an existing sheet ([fd55645](https://github.com/gfargo/pixelkiln/commit/fd55645efa1ea815c666e3b013a1b1105066924c))
* **pack:** composite a style's sprites into a sheet + JSON atlas ([baa9791](https://github.com/gfargo/pixelkiln/commit/baa9791658fd2e64a9b5bac0d54ac530066c7bc8))
* **pack:** expose packSprites, and accept an explicit input list ([cef33b9](https://github.com/gfargo/pixelkiln/commit/cef33b95231a1917f68998e3581c03c35953528e))
* **pick,salvage:** name the style in every review tab, not just the generic title ([0424d3e](https://github.com/gfargo/pixelkiln/commit/0424d3e362e7af76bff03fa7ffe34eede931678b))
* **pixflux:** let a style keep its background ([3efd27e](https://github.com/gfargo/pixelkiln/commit/3efd27e7260b4005b6e10f085a1f8730531c8779))
* **salvage:** add "Discard all undecided", mirroring "Keep all undecided" ([09f2f6d](https://github.com/gfargo/pixelkiln/commit/09f2f6de0753330337040025d945f6a6b14dda2b))
* **salvage:** recognise a sibling project's style even in a single-style manifest ([72286ea](https://github.com/gfargo/pixelkiln/commit/72286ea5a90e79ac4162967e02f804dbf827b855))
* **tiles:** add a tiles generator for ground tiles and connectable sets ([b4f5cbf](https://github.com/gfargo/pixelkiln/commit/b4f5cbfef4c4480431cc02947791b35763abe674))
* **tiles:** expose outlineMode; refuse tileFeature + styleImages ([cee1fa7](https://github.com/gfargo/pixelkiln/commit/cee1fa7aa811f10ae39ce9e1d1ecb328c8731ed3))

### Performance Improvements

* cache remote hashes, parallelise fetch, drop the v1 lock path ([eed5450](https://github.com/gfargo/pixelkiln/commit/eed5450f7083c9d51b676cb3aea799a9542f5d62))
