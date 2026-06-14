# GitHub Pages deploy

This app can run on GitHub Pages as a static site.

## Steps

1. Create a GitHub repository.
2. Upload the contents of this `etf-chart-app` folder.
3. In GitHub, open `Settings` -> `Pages`.
4. Set `Build and deployment` to `GitHub Actions`.
5. Push to `main` or run `Deploy GitHub Pages` manually from the Actions tab.

The workflow refreshes `data/*.json` during deployment, so the public chart can work without a server.

## Limitation

GitHub Pages is static hosting. The chart data updates when the GitHub Actions workflow runs, not continuously in real time.
