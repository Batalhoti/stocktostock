<img src="public/stock-to-stock.png" width="64" height="64" alt="Stock to Stock logo">

# Stock to Stock

**English** · [Português (Brasil)](README.pt-BR.md)

**Stock is for stocking stock.**

Stock to Stock is a self-hosted inventory for your workshop. Find fasteners, boards, power supplies, cables, and spare parts. Log what comes in and goes out, and check whether you have enough stock to build a project.

[Installation](#installation) · [How to use](#how-to-use) · [CSV import](#csv-import) · [Backup and restore](#backup-and-restore)

![Fastener drawer with a bin map, category filters, occupancy, and a selected part](docs/screenshots/drawer-map.png)

## Installation

### With Docker Compose

1. Install Docker with Compose. [Install Docker](https://docs.docker.com/get-docker/).
2. In **Releases**, download the `compose.yaml` asset for the version you want. Save it in a folder named `stock-to-stock`.
3. Open a terminal in that folder and run the command below.

   ```bash
   docker compose up -d
   ```

4. Open [http://127.0.0.1:8787](http://127.0.0.1:8787). On the first screen, choose a **username and password** and select **Create account**. Sign in with that account on your next visit.

![First-run screen with fields for a username and password](docs/screenshots/setup.png)

Docker downloads the selected image and creates the `stock-data` volume for SQLite. To upgrade, replace `compose.yaml` with the file from the new release, keep it in the same folder, and run `docker compose up -d` again.

If a release asset is unavailable or you want to run a local checkout, follow the [installation guide for the source code](docs/install-from-source.md).

### Access over your local network

Create the first account while the app is accessible only on the server. If the server has no desktop, open an SSH tunnel from your computer and visit [http://127.0.0.1:8787](http://127.0.0.1:8787) while the tunnel is active.

```bash
ssh -L 127.0.0.1:8787:127.0.0.1:8787 user@SERVER_IP
```

Then save `INVENTARIO_BIND=SERVER_IP` in an `.env` file next to the Compose file, run `docker compose up -d`, and open `http://SERVER_IP:8787` from other devices on the network.

Use [`.env.example`](.env.example) as a reference for these settings.

| Compose variable | Default | Purpose |
| --- | --- | --- |
| `INVENTARIO_BIND` | `127.0.0.1` | Server interface that accepts connections. |
| `INVENTARIO_PORT` | `8787` | Port used in the browser. |
| `INVENTARIO_DIR` | `stock-data` | Persistent SQLite volume. Set it to a path such as `./data` to store data in a directory on the server. |
| `INVENTARIO_BACKUP_TZ` | `America/Sao_Paulo` | Time zone that defines each backup date. |
| `INVENTARIO_UID` and `INVENTARIO_GID` | `1000` | Container user and group IDs. If you bind a host directory, give these IDs write access. |
| `INVENTARIO_COOKIE_SECURE` | `0` | Set to `1` when the browser connects through an HTTPS proxy. |

## How to use

The screenshots show the English interface with sample inventory. The app uses the first supported language in your browser preferences and falls back to Portuguese. Use **BR / EN**, between **BOM** and the three-dot menu, to switch languages.

### Cabinets, drawers, shelves, and boxes

1. Open **Cabinets**, select **New cabinet**, and name the storage location. Use the **+** icons on its card to add a drawer, shelf, box, or part.
2. When creating a drawer, shelf, or box, choose **With a bin grid** or **Without a grid**. Locations without a grid can hold loose parts and nested boxes. In a grid, assign each part to a bin with a specific position.
3. Use the pencil or trash icon on a location card to rename or delete it. The delete dialog shows the locations and stock quantities affected.

![Cabinet cards with drawers, shelves, and controls for adding storage](docs/screenshots/cabinets.png)

The search field in a shelf or box filters the parts and boxes at that location. Select a part name to open its details, or use **−** and **+** to adjust stock directly from the list.

![Shelf with a local search field, an inner box, and a stepper driver](docs/screenshots/shelf.png)

### Drawer maps and bins

- **Row 1 is at the bottom**, at the front of the drawer. Select an empty cell to add a bin. Enter its width and depth in grid cells, such as **2 × 1**.
- Use **Dimensions** to change the number of rows and columns. **Occupancy** shows how many cells are in use. Use **Categories** to filter the bins by category.
- Switch between **Map** and **Table** using the icons in the header. With a bin selected on the map, use the arrow keys to move between bins.
- Use **Move bin** or enable **Drag bins** to rearrange the drawer. Dropping a bin on another swaps their positions when both fit in the new spaces.
- Each bin holds one part type, and each part has one active location. Empty bins stay on the map for restocking. Use **Archive bin** to free the cells and keep the history.

### Parts, search, and photos

Use **Search stock** in **Cabinets** or **Parts** to find items by name, location, or category. Sort the **Parts** table by name, category, quantity, or location. The table shows occupancy for locations with a grid. Select the location icon to open the part's storage location.

![Parts table with categories, quantities, locations, and inventory actions](docs/screenshots/parts.png)

When adding a part, type its name to see suggestions from the existing inventory. Pick a category or enter a new name to create one with a randomly assigned color. Quantities are tracked in **whole units** or **whole centimeters**. You can attach a photo when creating or editing a part. Hover over the image icon in the parts table or focus it with the keyboard to preview the photo.

Use the **pencil** to edit a part or correct the counted quantity. The **trash icon** opens a confirmation dialog. If an older database has one part in several locations, use **Consolidate** to combine the stock at the location you choose to keep.

### Withdraw, restock, and count

- Use **Withdraw** to record stock used. For parts counted in units, the shortcuts show up to four distinct quantities from recent withdrawals across your inventory, most recent first. They start with **1**, **2**, and **5**. You can also type any quantity. Undo an accidental withdrawal from the notification or movement history.
- Use **Add** to restock or record a return. To correct a mismatch, edit the part and enter the actual count. The difference appears in the history as a **Stock adjustment**.
- To count by weight, enter a sample quantity and its weight. Then enter the net batch weight under **Calculate by weight**. The app rounds the estimate to the nearest whole unit and lets you check it before saving.

![Quick withdrawal dialog with shortcuts for 1, 2, and 5 units](docs/screenshots/withdraw.png)

The example uses **20 screws weighing 10.4 g** as the reference. The same form includes the category, stock unit, bin dimensions, and optional photo.

![Part editor with a weight reference, grid preview, and optional photo field](docs/screenshots/edit-part.png)

### Purchase prices

Enter the **batch price** in Brazilian reais when adding a part or restocking it. The part details show the latest recorded price and the quantity in that batch. Open **Price history** to see the date, quantity, amount paid, and location for earlier purchases.

![Price history showing two restocks and their batch prices](docs/screenshots/price-history.png)

### Bills of materials and project availability

Open **BOM**, select **New BOM**, and name the project. Add the required parts and quantities or import them from a CSV. Select a catalog suggestion when the part already exists. Open the saved BOM to compare requirements with current stock, check shortages, and locate available parts. Record withdrawals when you take the parts for the project.

![Sensor mount BOM showing available parts, shortages, and a missing catalog entry](docs/screenshots/bom.png)

To try it, import the [sample inventory](examples/workshop-inventory.csv) and add the rows from [sensor-mount-bom.csv](examples/sensor-mount-bom.csv) to a BOM. Use the columns `Part` and `Quantity`, or the Portuguese headers `Peça` and `Quantidade`. `Unit` or `Unidade` is optional and accepts `un`, `pcs`, or `cm`.

### Categories

In **⋯ → Categories**, create or rename categories and change their color using the picker or a hex value. The app suggests a color for each new category. To delete a category in use, first move its parts to another category.

![Category list with colors and controls for editing and deleting](docs/screenshots/categories.png)

### History, usage, and export

In **⋯ → History**, review withdrawals and stock adjustments, with a filter for movement type. **View history** on a part opens the records for that location. In the full history view, select **Export** to download inventory or history as CSV, or both together as JSON.

![Movement history showing two withdrawals and one stock adjustment](docs/screenshots/history.png)

In **⋯ → Usage**, filter by date range and part. The report totals withdrawals in units and centimeters separately. If you withdraw four screws and return one using **Add**, the report counts four withdrawn. Use **Undo** to reverse a withdrawal that was entered by mistake.

![Usage report with filters and separate totals for units and centimeters](docs/screenshots/usage.png)

## CSV import

Use **Import CSV** at the top of **Cabinets** to import an entire cabinet, or use the icon inside an open location to import into it. The dialog lets you download a template, choose a file, or paste a table. The [sample inventory](examples/workshop-inventory.csv) includes two cabinets, a gridded drawer, a shelf, nested boxes, and parts.

![Import dialog with a template download, file upload, and paste field](docs/screenshots/import-csv.png)

| Columns | How to fill them in |
| --- | --- |
| `Type`, `Location`, `Name` | Use types such as `Cabinet`, `Drawer`, `Shelf`, `Box`, and `Part`. Separate levels with ` / `. Leave the location blank to use the open destination or declare a top-level cabinet. |
| `Category`, `Quantity`, `Unit` | Use an existing category or create one by entering its name. Enter a whole number. Use `un` or `pcs` for parts and `cm` for lengths. |
| `Position`, `Width`, `Depth` | For a gridded location, enter a position such as `A1` and the size in cells. The default bin size is **1 × 1**. |
| `Columns`, `Rows`, `Grid` | For a new location, choose whether to use a grid with `Yes` or `No` and set its dimensions if needed. The default grid size is **6 × 4**. |

The importer accepts English and Portuguese headers and supports comma, semicolon, and tab delimiters. It reuses compatible locations and assigns colors to new categories. A duplicate part, overlapping bin, or other error cancels the entire import and identifies the record to review.

## Backup and restore

Stock to Stock keeps one SQLite backup per day with saved changes. It checks every minute and refreshes that day's file after further changes. Days spent only browsing or signing in are skipped. The app keeps the 10 most recent daily backups under `/data/backups` in the persistent volume.

```bash
docker compose cp inventario:/data/backups ./backup-stock-to-stock
```

To check a restore, copy the chosen `inventario-YYYY-MM-DD.sqlite` to a separate directory as `inventario.sqlite`. Use that directory as `INVENTARIO_DIR` in Compose, or as `INVENTARIO_DATA` if running Node.js directly. Give the app's user write access. Open the restored inventory and check quantities, photos, and history.

## Code and tests

The interface uses HTML, CSS, and JavaScript. The server runs on Node.js with its built-in SQLite module. The Docker image includes Node.js, and running from source requires no npm packages.

- [`src/`](src/) contains the HTTP server, inventory logic, and SQLite code.
- [`public/`](public/) contains the interface, styles, assets, and translations.
- [`test/`](test/) contains automated tests that use temporary databases.
- [`examples/`](examples/) contains CSV files for trying the import features.

```bash
node --test
```

## Acknowledgments

Thanks to Diem for sharing ideas for Stock to Stock.

## License

Distributed under the **GNU General Public License v3.0**. [Full license](LICENSE) · [SPDX identifier](https://spdx.org/licenses/GPL-3.0-only.html).
