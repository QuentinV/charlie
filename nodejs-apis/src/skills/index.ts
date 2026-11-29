import { RestApis } from "../types";
import recipes from './recipes/api';
import shopping from './shopping/api';
import timers from './timers/api';

export const apis: RestApis = {
    ...recipes,
    ...shopping,
    ...timers
}