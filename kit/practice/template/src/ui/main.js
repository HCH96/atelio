import { command } from '../logic/game.js';
import { load, save } from '../save/save.js';

let state = load(localStorage);
const coins = document.querySelector('#coins');

const draw = () => { coins.value = state.coins; };

document.querySelector('#collect').addEventListener('click', () => {
  state = command(state, 'collect');
  save(localStorage, state);
  draw();
});

draw();
