import { Tools } from '../../types';
import greetings from './impl/greet';
import devices from './impl/devices';
import timer from './impl/timer';
import questions from './impl/questions';
import profile from './impl/profile';
import memory from './impl/memory';
import shopping from './impl/shopping';
import recipes from './impl/recipes';
import cook from './impl/cook';
import vision from './impl/vision';

export const getActions = async (): Promise<Tools> => ({
    ...greetings,
    ...devices,
    ...timer,
    ...questions,
    ...profile,
    ...memory,
    ...shopping,
    ...recipes,
    ...cook,
    ...vision,
});
