import {calculateReport} from './report-engine.js';

self.onmessage = ({data:{rounds,catalog,filter}}) => {
  self.postMessage(calculateReport(rounds,catalog,filter));
};
