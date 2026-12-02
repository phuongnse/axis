import { lazy, Suspense } from 'react'
import type { ChartData } from './chartOption'
import { visuallyHidden } from './visuallyHidden'

export type { ChartData, ChartKind, ChartSeries } from './chartOption'

const LazyChartDrawing = lazy(() => import('./ChartDrawing'))

export interface ChartProps extends ChartData {
  /** The chart's accessible name, and the caption of its data table. */
  title: string
  /** The height in pixels. */
  height?: number
  /** Writes a value on the value axis, in the tooltip and in the data table. Without it the chart writes a value as the library does. */
  format?: (value: number) => string
  /** The header of the data table's first column, which holds the categories. */
  categoryTitle: string
}

/**
 * A bar, line or pie chart in the Axis theme, with its data in a table, inside a hidden wrapper, that only screen
 * readers reach, see docs/reference/detail-chart-kpi-widgets.md#chart-widget. The table has the category and each
 * series as columns. The chart library loads when the first chart shows, and the table shows without waiting for it.
 */
export function Chart({ title, height = 320, format, categoryTitle, ...data }: ChartProps) {
  return (
    <>
      <Suspense fallback={<div aria-busy="true" style={{ height }} />}>
        <LazyChartDrawing title={title} height={height} format={format} {...data} />
      </Suspense>
      <div style={visuallyHidden}>
        <table>
          <caption>{title}</caption>
          <thead>
            <tr>
              <th scope="col">{categoryTitle}</th>
              {data.series.map((series, index) => (
                <th key={index} scope="col">
                  {series.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.categories.map((category, row) => (
              <tr key={row}>
                <th scope="row">{category}</th>
                {data.series.map((series, index) => {
                  const value = series.values[row] ?? null
                  const shown = value === null ? '' : format ? format(value) : String(value)
                  return <td key={index}>{series.texts?.[row] ?? shown}</td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
