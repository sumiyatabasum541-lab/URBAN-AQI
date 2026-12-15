/** Tree-shaken ECharts setup: register only the components this site uses. */
import * as echarts from "echarts/core";
import {
  LineChart,
  BarChart,
  ScatterChart,
  HeatmapChart,
} from "echarts/charts";
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  TitleComponent,
  DataZoomInsideComponent,
  DataZoomSliderComponent,
  VisualMapComponent,
  CalendarComponent,
  MarkAreaComponent,
  MarkLineComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import ReactEChartsCore from "echarts-for-react/lib/core";

echarts.use([
  LineChart,
  BarChart,
  ScatterChart,
  HeatmapChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  TitleComponent,
  DataZoomInsideComponent,
  DataZoomSliderComponent,
  VisualMapComponent,
  CalendarComponent,
  MarkAreaComponent,
  MarkLineComponent,
  CanvasRenderer,
]);

export { echarts, ReactEChartsCore };

export const chartTheme = {
  textStyle: { fontFamily: "'Source Sans 3', system-ui, sans-serif", color: "#54687C" },
  axisLine: { lineStyle: { color: "rgba(22,40,58,0.25)" } },
  splitLine: { lineStyle: { color: "rgba(22,40,58,0.10)" } },
};
