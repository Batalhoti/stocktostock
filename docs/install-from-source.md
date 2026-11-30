# Install from source

[Português (Brasil)](instalacao-do-codigo.md) · [Back to the README](../README.md)

Use this guide to test changes or run Stock to Stock from a local checkout.

## Docker

Run the following command from the repository root.

```bash
docker compose -f compose.yaml -f compose.build.yaml up -d --build
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787). If the database is empty, the first screen asks for a username and password to create the account. Docker keeps the database in the project's `stock-data` volume.

Use the same two `-f` arguments when viewing logs or stopping this installation. To use an existing data directory, keep its path in `INVENTARIO_DIR` and the corresponding user and group IDs in `.env`.

## Node.js

Install Node.js 24 or newer and run the following command from the repository root.

```bash
node src/server.mjs
```

Open [http://127.0.0.1:8080](http://127.0.0.1:8080). SQLite is stored in `data`. To customize the server, set `PORT`, `INVENTARIO_HOST`, or `INVENTARIO_DATA` in the process environment.

Run `node --test` to run the automated tests.

## Publishing on GitHub

1. Include the `.github` directory when pushing the source code.
2. Push a tag matching the version in `package.json`. The [release workflow](../.github/workflows/release.yml) runs the tests, publishes the `linux/amd64` and `linux/arm64` image to GHCR, and attaches a `compose.yaml` with the image address to the release. [Docker multi-platform builds](https://docs.docker.com/build/ci/github-actions/multi-platform/).

   ```bash
   git tag v1.4.5
   git push origin v1.4.5
   ```

3. For private installs, keep the container package private and sign in to GHCR from Docker with an account that can read the package. To allow anonymous downloads, set the package visibility to **Public**. [GitHub Container Registry access and visibility](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).

Download the installation Compose file from the release's **Assets**. The `compose.yaml` in the source tree is the template for that asset.
