# Instalação pelo código-fonte

[English](install-from-source.md) · [Voltar ao README](../README.pt-BR.md)

Use este guia para testar mudanças ou executar o Stock to Stock a partir de um clone do repositório.

## Docker

Execute o comando abaixo na raiz do repositório.

```bash
docker compose -f compose.yaml -f compose.build.yaml up -d --build
```

Abra [http://127.0.0.1:8787](http://127.0.0.1:8787). Se o banco estiver vazio, a primeira tela pede usuário e senha para criar a conta. O Docker mantém o banco no volume `stock-data` do projeto.

Use os mesmos dois arquivos `-f` ao consultar os logs ou parar essa instalação. Para usar uma pasta existente, preserve o caminho em `INVENTARIO_DIR` e os IDs de acesso ao diretório no `.env`.

## Node.js

Instale Node.js 24 ou superior e execute o comando abaixo na raiz do projeto.

```bash
node src/server.mjs
```

Abra [http://127.0.0.1:8080](http://127.0.0.1:8080). O SQLite fica na pasta `data`. Para personalizar a execução, defina `PORT`, `INVENTARIO_HOST` ou `INVENTARIO_DATA` no ambiente do processo.

Para rodar os testes automatizados, use `node --test`.

## Publicação no GitHub

1. Inclua a pasta `.github` ao enviar o código ao repositório.
2. Envie uma tag que corresponda à versão do `package.json`. O [workflow](../.github/workflows/release.yml) testa o app, publica a imagem para `linux/amd64` e `linux/arm64` no GHCR e cria a release com um `compose.yaml` que aponta para essa imagem. [Build multiplataforma](https://docs.docker.com/build/ci/github-actions/multi-platform/).

   ```bash
   git tag v1.4.5
   git push origin v1.4.5
   ```

3. Para uma instalação privada, mantenha o pacote privado e autentique o Docker no GHCR com uma conta com acesso de leitura. Para permitir downloads anônimos, escolha a visibilidade **pública**. [Acesso e visibilidade no GHCR](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).

Na seção **Assets** da release, baixe o Compose que os usuários devem usar. O arquivo `compose.yaml` do código-fonte também serve de modelo para gerar esse artefato.
