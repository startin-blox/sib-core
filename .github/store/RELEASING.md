# Releasing @startinblox/store

`@startinblox/core` stays at 2.0.6 on npm: nothing here publishes to it. The store has its own `0.x` versions, chosen by hand.

## Once: the first version
npm's trusted publishing is set up in the settings of a package, so the package has to exist first.

1. On GitHub, create the environment `npm` (Settings, Environments). Add the people who may approve a release as required reviewers, and allow the `master` branch only. **Do this first:** GitHub creates a missing environment without any protection.
2. Run the workflow "Release store" on `master` with version `0.1.0`, and leave `publish` unticked. Download the `store-package` artifact and unzip it.
3. With an npm account that may publish in the `@startinblox` organisation:
   ```sh
   npm login
   npm publish ./startinblox-store-0.1.0.tgz --access public
   ```
4. On npmjs.com, in the settings of `@startinblox/store`, add a trusted publisher for GitHub Actions: organization `startin-blox`, repository `sib-core`, workflow `release-store.yml`, environment `npm`. Allow `npm publish`. It expires if it is not used within 2 days, so publish `0.1.1` with the workflow soon after.
5. Once that works, choose "Require two-factor authentication and disallow tokens" under Publishing access.

## Each release
1. Check that CI is green on `master`.
2. Run "Release store" on `master` with the new version and `publish` unticked, and try the package.
3. Run it again with `publish` ticked, and approve it.

A version such as `0.2.0-beta.1` is published under the `next` tag. A published version cannot be replaced: publish a new one.
