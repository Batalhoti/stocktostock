<img src="public/stock-to-stock.png" width="64" height="64" alt="Logo do Stock to Stock">

# Stock to Stock

**Português (Brasil)** · [English](README.md)

**Estoque é para estocar.**

Stock to Stock é um inventário que você instala no PC ou no servidor da sua oficina. Use para localizar parafusos, placas, fontes, cabos e peças de reposição, registrar o que entrou e saiu e conferir se tem material suficiente para montar um projeto.

[Instalação](#instalação) · [Como usar](#como-usar) · [Importação por CSV](#importação-por-csv) · [Backup e restauração](#backup-e-restauração)

![Gaveta de fixadores com mapa de potes, categorias, ocupação e peça selecionada](docs/screenshots/drawer-map.png)

## Instalação

### Com Docker Compose

1. Instale o Docker com Compose. [Instalar Docker](https://docs.docker.com/get-docker/).
2. Em **Releases**, baixe `compose.yaml` da versão desejada e salve em uma pasta chamada `stock-to-stock`.
3. Abra o terminal nessa pasta e execute o comando abaixo.

   ```bash
   docker compose up -d
   ```

4. Acesse [http://127.0.0.1:8787](http://127.0.0.1:8787). Na primeira tela, escolha **usuário e senha** e clique em **Criar conta**. Nos próximos acessos, entre com essa conta.

![Tela do primeiro acesso com campos de usuário e senha](docs/screenshots/setup.png)

O Docker baixa a imagem da versão escolhida e cria o volume `stock-data` para guardar o SQLite. Para atualizar, substitua o `compose.yaml` pelo da nova release, mantendo a mesma pasta, e execute `docker compose up -d` novamente.

Para usar o código deste repositório diretamente, consulte o [guia de instalação pelo código-fonte](docs/instalacao-do-codigo.md).

### Acesso pela rede local

Crie a primeira conta com o app acessível apenas no servidor. Se o servidor estiver sem interface gráfica, abra um túnel SSH no seu computador e acesse [http://127.0.0.1:8787](http://127.0.0.1:8787) enquanto o túnel estiver ativo.

```bash
ssh -L 127.0.0.1:8787:127.0.0.1:8787 usuario@IP_DO_SERVIDOR
```

Depois, salve `INVENTARIO_BIND=IP_DO_SERVIDOR` em um arquivo `.env` ao lado do Compose, rode `docker compose up -d` e abra `http://IP_DO_SERVIDOR:8787` nos outros dispositivos da rede.

Você pode usar [`.env.example`](.env.example) como referência para os outros ajustes.

| Variável do Compose | Padrão | Para que serve |
| --- | --- | --- |
| `INVENTARIO_BIND` | `127.0.0.1` | Interface do servidor que aceita conexões. |
| `INVENTARIO_PORT` | `8787` | Porta usada no navegador. |
| `INVENTARIO_DIR` | `stock-data` | Volume persistente com o SQLite. Use `./data` para guardar em uma pasta do servidor. |
| `INVENTARIO_BACKUP_TZ` | `America/Sao_Paulo` | Fuso horário usado para definir a data de cada backup. |
| `INVENTARIO_UID` e `INVENTARIO_GID` | `1000` | IDs do usuário do container. Ao usar uma pasta, ajuste os IDs para que tenham permissão de escrita nela. |
| `INVENTARIO_COOKIE_SECURE` | `0` | Use `1` quando o acesso pelo navegador passar por um proxy HTTPS. |

## Como usar

As capturas abaixo mostram a interface em inglês e um inventário fictício. O aplicativo começa no primeiro idioma compatível do navegador e usa português quando nenhuma preferência tem suporte. Use **BR / EN**, entre **BOM** e o menu de três pontos, para trocar o idioma.

### Armários, gavetas, prateleiras e caixas

1. Em **Armários**, clique em **Novo armário** e dê um nome ao local físico. Use os ícones **+** no cartão dele para adicionar uma gaveta, prateleira, caixa ou peça.
2. Ao criar uma gaveta, prateleira ou caixa, escolha **Com grade de potes** ou **Sem grade**. Sem grade, cadastre peças soltas e caixas internas, inclusive caixas dentro de caixas. Com grade, cadastre as peças em potes com posição definida.
3. Para renomear ou excluir um endereço, use o lápis ou a lixeira no cartão correspondente. A exclusão pede confirmação e informa os endereços e saldos afetados.

![Armários com cartões de gavetas e prateleiras e ações de cadastro](docs/screenshots/cabinets.png)

Na prateleira ou caixa, a busca filtra as peças e caixas daquele endereço. Clique no nome da peça para abrir os detalhes ou use **−** e **+** para movimentar o saldo direto na lista.

![Prateleira com busca local, caixa interna e um driver cadastrado](docs/screenshots/shelf.png)

### Mapa da gaveta e cadastro de potes

- A **linha 1 fica embaixo**, na frente da gaveta. Clique em uma célula livre para cadastrar um pote. Informe a largura e a profundidade em células, como **2 × 1**.
- **Dimensões** muda o número de linhas e colunas. **Ocupação** mostra quantas células estão em uso. **Categorias** filtra os potes por cor.
- Alterne entre **Mapa** e **Tabela** pelos ícones do cabeçalho. Com um pote selecionado no mapa, use as setas do teclado para navegar entre os potes.
- Para reorganizar, use **Mover pote** ou ative **Arrastar potes**. Soltar sobre outro pote troca as posições quando os dois cabem nos novos espaços.
- Cada pote guarda uma peça e cada peça tem um endereço ativo. Um pote com saldo zero continua no mapa para reposição. Use **Arquivar pote** para liberar as células e conservar o histórico.

### Peças, busca e fotos

Use **Buscar no stock** em **Armários** ou **Peças** para localizar por nome, endereço ou categoria. A tabela de **Peças** pode ser ordenada por nome, categoria, saldo ou endereço. Quando um endereço tem grade, a tabela mostra a porcentagem de ocupação. O ícone de localização abre o endereço da peça.

![Tabela de peças com categorias, saldos, endereços e atalhos de movimentação](docs/screenshots/parts.png)

Ao cadastrar, digite o nome para ver sugestões de peças que já existem no estoque. Selecione uma categoria ou digite um nome novo para cadastrá-la com cor aleatória. As peças podem ser contadas em **unidades inteiras** ou medidas em **centímetros inteiros**. Anexe uma foto opcional no cadastro ou na edição. Na tabela de peças, o ícone de imagem abre a prévia ao passar o mouse ou receber foco.

Use o **lápis** para editar a ficha ou corrigir a quantidade contada. A **lixeira** abre a confirmação de exclusão. Ao abrir um banco antigo com uma peça em vários endereços, use **Regularizar** para reunir o saldo no endereço que vai ficar.

### Retirada, reposição e contagem

- **Retirar** registra o uso. Para peças em unidades, os atalhos mostram até quatro quantidades distintas das últimas retiradas de todo o estoque, começando pela mais recente. Os valores iniciais são **1**, **2** e **5**. Você também pode digitar outra quantidade. Uma retirada registrada por engano pode ser desfeita pelo aviso ou no histórico.
- **Adicionar** repõe saldo e também registra devoluções. Para corrigir uma divergência de contagem, edite a peça e informe a quantidade que encontrou. A diferença aparece no histórico como **Edição de saldo**.
- Para contar pelo peso, informe a quantidade e o peso de uma amostra. Depois, digite o peso líquido do lote em **Calcular pelo peso**. O app arredonda a estimativa para a unidade inteira mais próxima e permite conferir a contagem antes de salvar.

![Retirada rápida com atalhos para 1, 2 e 5 unidades e campo de quantidade](docs/screenshots/withdraw.png)

O exemplo abaixo usa **20 parafusos que pesam 10,4 g** como referência. O mesmo formulário define categoria, unidade, dimensões do pote e foto.

![Edição de peça com referência de pesagem, prévia da grade e campo de foto](docs/screenshots/edit-part.png)

### Valores pagos

Informe o **valor pago pelo lote** em reais no cadastro inicial ou ao adicionar estoque. Ao selecionar a peça, o app mostra o último valor informado com a quantidade do lote. Abra **Histórico de valores** para consultar data, quantidade, valor e endereço das entradas.

![Histórico de valores com duas reposições e preços de lote](docs/screenshots/price-history.png)

### BOM e disponibilidade para um projeto

Em **BOM**, clique em **Nova BOM** e cadastre um nome para o projeto. Adicione as peças e quantidades ou importe um CSV. Ao digitar o nome, selecione uma das sugestões do catálogo quando houver correspondência. Abra a BOM salva para comparar o necessário com o saldo atual, conferir a falta e localizar as peças disponíveis. A conferência consulta o estoque e deixa a retirada para quando você separar as peças.

![BOM de um suporte de sensor com materiais disponíveis, insuficientes e ausentes do catálogo](docs/screenshots/bom.png)

Para praticar, importe o [estoque de exemplo](examples/workshop-inventory.csv) e, dentro de uma BOM, adicione as linhas de [sensor-mount-bom.csv](examples/sensor-mount-bom.csv). Use as colunas `Peça` e `Quantidade` ou `Part` e `Quantity`. `Unidade` ou `Unit` é opcional e aceita `un`, `pcs` ou `cm`.

### Categorias

Em **⋯ → Categorias**, crie, renomeie ou mude a cor de uma categoria em um seletor visual ou digitando o hexadecimal. O app propõe uma cor ao criar. Para excluir uma categoria usada, reclassifique as peças vinculadas primeiro.

![Lista de categorias com cores e ações de edição e exclusão](docs/screenshots/categories.png)

### Histórico, consumo e exportação

Em **⋯ → Histórico**, consulte retiradas e edições de saldo e filtre pelo tipo de movimentação. **Ver histórico** na peça abre os registros daquele endereço. No histórico geral, use **Exportar** para baixar estoque ou histórico em CSV, ou os dois juntos em JSON.

![Histórico de movimentações com duas retiradas e uma edição de saldo](docs/screenshots/history.png)

Em **⋯ → Consumo**, filtre por período e peça. O relatório soma as retiradas em unidades e centímetros separadamente. Se você retirou quatro parafusos e devolveu um por **Adicionar**, o consumo registra quatro retirados. Use **Desfazer** quando a retirada tiver sido lançada por engano e precisar ser revertida.

![Relatório de consumo com filtros e totais separados para unidades e centímetros](docs/screenshots/usage.png)

## Importação por CSV

Use o ícone **Importar CSV** no topo de **Armários** para importar um armário completo, ou o ícone no endereço aberto para importar dentro dele. O diálogo permite baixar um modelo, escolher um arquivo ou colar a tabela. O [estoque de exemplo](examples/workshop-inventory.csv) contém dois armários, uma gaveta com grade, uma prateleira, caixas aninhadas e peças.

![Diálogo para baixar um modelo e importar um estoque por CSV](docs/screenshots/import-csv.png)

| Colunas | Como preencher |
| --- | --- |
| `Tipo`, `Endereço`, `Nome` | Use tipos como `Armário`, `Gaveta`, `Prateleira`, `Caixa` e `Peça`. Separe níveis com ` / `. Deixe o endereço vazio para usar o destino aberto ou declarar um armário no nível principal. |
| `Categoria`, `Quantidade`, `Unidade` | Crie ou use uma categoria existente. Informe uma quantidade inteira e use `un` ou `pcs` para peças, ou `cm` para comprimento. |
| `Posição`, `Largura`, `Profundidade` | Em uma grade, indique uma posição como `A1` e o tamanho do pote em células. O padrão do pote é **1 × 1**. |
| `Colunas`, `Linhas`, `Grade` | Para um local novo, use `Sim` ou `Não` para escolher a grade e informe as dimensões quando necessário. O padrão da grade é **6 × 4**. |

O importador aceita cabeçalhos em português e inglês. Use vírgula, ponto e vírgula ou tabulação como separador. Endereços compatíveis são reaproveitados e categorias novas recebem cores automaticamente. Se houver uma peça já guardada, sobreposição ou outro erro, o arquivo inteiro é cancelado e a mensagem indica o registro a revisar.

## Backup e restauração

O Stock to Stock mantém uma cópia do SQLite por dia com alterações salvas. O app verifica a cada minuto e atualiza o arquivo do dia se houver novas mudanças. Dias em que você apenas consulta o estoque ou entra na conta ficam sem cópia. Os 10 backups diários mais recentes ficam em `/data/backups`, no volume persistente.

```bash
docker compose cp inventario:/data/backups ./backup-stock-to-stock
```

Para conferir uma restauração, copie o arquivo `inventario-AAAA-MM-DD.sqlite` escolhido para uma pasta separada com o nome `inventario.sqlite`. Aponte `INVENTARIO_DIR` para essa pasta no Compose ou use `INVENTARIO_DATA` se estiver executando com Node.js. Dê permissão de escrita ao usuário do app. Abra o inventário restaurado e confira saldos, fotos e histórico.

## Código e testes

A interface usa HTML, CSS e JavaScript. O servidor usa Node.js e o SQLite incluído no runtime. A imagem Docker já vem com o Node.js, e a execução pelo código-fonte dispensa instalar pacotes npm.

- [`src/`](src/) contém o servidor HTTP, as regras de estoque e o acesso ao SQLite.
- [`public/`](public/) contém a interface, os estilos, os recursos e as traduções.
- [`test/`](test/) contém os testes automatizados, que usam bancos temporários.
- [`examples/`](examples/) contém arquivos CSV para testar a importação.

```bash
node --test
```

## Agradecimentos

Obrigado ao Diem pelas ideias que sugeriu para o Stock to Stock.

## Licença

Distribuído sob a **GNU General Public License v3.0**. [Leia a licença completa](LICENSE) · [Identificador SPDX](https://spdx.org/licenses/GPL-3.0-only.html).
