import { emptyRecipe, models, type Recipe } from '../core/recipe.js'
import station from '../../assets/station.webp'
import midnight from '../../assets/midnight.webp'
import valley from '../../assets/valley.webp'

export const examples = [
  { name: '星河之下', image: station, model: models[0], fast: true, seed: 106948398 },
  { name: '山巅微光', image: midnight, model: models[0], fast: false, seed: 3280070968 },
  { name: '观星之夜', image: valley, model: models[1], fast: false, seed: null }
]
export function sampleRecipe(index: number): Recipe {
  const v = examples[index]
  return {
    ...emptyRecipe(),
    title: v.name,
    brief: '夜色里的山顶有一间木质观星台，窗内亮着暖灯。银河横贯天空，四周是安静的草坡。',
    prompt:
      'scenery, no humans, a small wooden observatory on a grassy hill, telescope, starry night, warm window light, peaceful atmosphere, anime background art',
    model: v.model,
    seed: v.seed,
    effort: v.fast ? 'medium' : 'high',
    steps: v.fast ? 14 : 23
  }
}
