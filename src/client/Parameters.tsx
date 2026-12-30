import React, { useState } from 'react'
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Dices,
  LocateFixed,
  Plus,
  RotateCcw,
  Trash2,
  Users
} from 'lucide-react'
import {
  character,
  emptyRecipe,
  isV5,
  MAX_SEED,
  medium,
  modelLabel,
  models,
  presets,
  samplers,
  schedules,
  type Character,
  type Recipe
} from '../core/recipe.js'
import { GroupTitle, IconButton, NumberBox, Range, Select, Toggle, useDesk } from './ui.js'
import { PromptBox } from './Prompts.js'

export function CharacterPanel() {
  const { d, change, ask } = useDesk()
  const [selected, select] = useState(0)
  const list = d.characters,
    limit = isV5(d) ? 32 : 6
  function update(index: number, patch: Partial<Character>) {
    change({ characters: list.map((v, i) => (i === index ? { ...v, ...patch } : v)) })
  }
  function add() {
    const chars = [...list, character.parse({ prompt: '', x: list.length === 1 ? 0.75 : 0.5 })]
    change({ characters: chars })
    select(chars.length - 1)
  }
  return (
    <div className="ni-stack">
      <GroupTitle
        group="characters"
        aside={
          <>
            <small>
              {list.filter((c) => c.enabled).length} / {limit}
            </small>
            <span className="ni-spacer" />
          </>
        }
      >
        角色与站位
      </GroupTitle>
      {!list.length ? (
        <div className="ni-empty ni-stack">
          <Users size={28} />
          <h3>把角色和环境分开写</h3>
          <p>在这里分别描述每个人的外观、服装与动作。场景和光线保留在画面描述里。</p>
          <button className="ni-soft" onClick={add}>
            <Plus />
            添加角色
          </button>
          {(d.brief || d.prompt) && (
            <button
              onClick={() =>
                ask({
                  label: '拆分角色',
                  body: d.title || '从当前画稿提取人物',
                  request:
                    '根据画稿和构想拆分角色，分别整理外观与动作并建议站位，环境和镜头留在主提示词，提交一套方案。'
                })
              }
            >
              让 AI 拆分角色
            </button>
          )}
        </div>
      ) : (
        <>
          <Toggle
            label="手动定位角色"
            value={d.useCoordinates}
            onChange={(useCoordinates) => change({ useCoordinates })}
          />
          {d.useCoordinates && (
            <div className="ni-position-wrap">
              <div
                className="ni-position"
                style={{ aspectRatio: d.width + '/' + d.height }}
                role="application"
                aria-label="角色位置图"
                onPointerDown={(e) => {
                  const node = e.currentTarget
                  const rect = node.getBoundingClientRect()
                  const n = selected >= 0 && selected < list.length ? selected : 0
                  update(n, {
                    x: Math.round((100 * (e.clientX - rect.left)) / rect.width) / 100,
                    y: Math.round((100 * (e.clientY - rect.top)) / rect.height) / 100
                  })
                  select(n)
                }}
              >
                {list.map(
                  (c, i) =>
                    c.enabled && (
                      <button
                        key={i}
                        style={{ left: c.x * 100 + '%', top: c.y * 100 + '%' }}
                        aria-pressed={i === selected}
                        aria-label={'选择角色 ' + (i + 1)}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => select(i)}
                      >
                        {i + 1}
                      </button>
                    )
                )}
              </div>
              <small>
                <LocateFixed size={12} /> 选中角色后点击画面定位
              </small>
            </div>
          )}
          {list.map((c, i) => (
            <section className="ni-character" key={i}>
              <div className="ni-row ni-tight">
                <button
                  className="ni-grow ni-plain ni-left"
                  aria-expanded={i === selected}
                  onClick={() => select(i === selected ? -1 : i)}
                >
                  {i === selected ? <ChevronUp /> : <ChevronDown />}
                  <span className="ni-mono">{String(i + 1).padStart(2, '0')}</span>
                  <b className="ni-ellipsis">{c.name || c.prompt || '新角色'}</b>
                </button>
                <Toggle label="启用" value={c.enabled} onChange={(enabled) => update(i, { enabled })} />
                <IconButton
                  label={'移除角色 ' + (i + 1)}
                  icon={Trash2}
                  onClick={() => {
                    change({ characters: list.filter((_, idx) => idx !== i) })
                    select(Math.max(0, i - 1))
                  }}
                />
              </div>
              {i === selected && (
                <div className="ni-stack ni-pad-top">
                  <input
                    maxLength={60}
                    value={c.name}
                    placeholder="角色名，仅在画台和对话中使用"
                    aria-label="角色名"
                    onChange={(e) => update(i, { name: e.target.value })}
                  />
                  {d.useCoordinates && (
                    <>
                      <Range label="水平 X" value={c.x} onChange={(x) => update(i, { x })} />
                      <Range label="垂直 Y" value={c.y} onChange={(y) => update(i, { y })} />
                    </>
                  )}
                  <PromptBox
                    small
                    label="角色描述"
                    value={c.prompt}
                    placeholder="例如，woman, short hair, red coat"
                    onChange={(prompt) => update(i, { prompt })}
                  />
                  <PromptBox
                    small
                    negative
                    label="角色排除词"
                    value={c.negative}
                    disabled={medium(d)}
                    placeholder={medium(d) ? 'Medium 不发送自定义排除词' : '只对这位角色生效'}
                    onChange={(negative) => update(i, { negative })}
                  />
                </div>
              )}
            </section>
          ))}
          <button className="ni-dashed" onClick={add} disabled={list.length >= limit}>
            <Plus />
            添加角色
          </button>
        </>
      )}
    </div>
  )
}

function changeModel(d: Recipe, model: Recipe['model']): Partial<Recipe> {
  const v5 = isV5({ ...d, model })
  return {
    model,
    effort: model === models[0] ? d.effort : 'high',
    schedule: v5 ? 'karras' : d.schedule,
    ...(!v5 ? { transparent: false, quality: d.quality === 'light' ? 'standard' : d.quality } : {})
  }
}
export const modelNames = Object.fromEntries(models.map((k) => [k, modelLabel(k)])) as Record<
  Recipe['model'],
  string
>
export function ModelSelect() {
  const { d, change } = useDesk()
  return (
    <Select
      label="图片模型"
      value={d.model}
      options={modelNames}
      onChange={(model) => change(changeModel(d, model))}
    />
  )
}
export function ParamsPanel() {
  const { d, change, note } = useDesk()
  const fast = medium(d)
  const updateDimension = (patch: Partial<Recipe>) => {
    if (d.mask) note('修改画幅会同时缩放底图与蒙版')
    change(patch)
  }
  return (
    <div className="ni-stack">
      <GroupTitle group="rendering">图片模型</GroupTitle>
      <div className="ni-row ni-wrap">
        <ModelSelect />
        {d.model === models[0] && (
          <div className="ni-seg">
            <button aria-pressed={!fast} onClick={() => change({ effort: 'high' })}>
              High
            </button>
            <button aria-pressed={fast} onClick={() => change({ effort: 'medium' })}>
              Medium
            </button>
          </div>
        )}
      </div>
      {fast && (
        <small>Medium 固定 14 步和 Euler Ancestral，使用重度排除预设。自定义排除词和引导重缩放已暂停。</small>
      )}
      <div className="ni-between">
        <span>数据集</span>
        <Select
          label="数据集"
          value={d.mode}
          options={{ anime: '动漫', furry: '兽人', background: '背景' }}
          onChange={(mode) => change({ mode })}
        />
      </div>
      {isV5(d) && (
        <div className="ni-row ni-wrap">
          <Toggle
            label="透明背景"
            value={d.transparent}
            onChange={(transparent) => change({ transparent })}
          />
          <Toggle label="提取引号内文字" value={d.autoText} onChange={(autoText) => change({ autoText })} />
        </div>
      )}
      <section className="ni-stack ni-rule">
        <GroupTitle
          group="dimensions"
          aside={<small>{((d.width * d.height) / 1000000).toFixed(2)} MP</small>}
        >
          画幅
        </GroupTitle>
        <div className="ni-frames">
          {presets.slice(0, 3).map(([width, height], index) => (
            <button
              key={width}
              aria-pressed={d.width === width && d.height === height}
              onClick={() => updateDimension({ width, height })}
            >
              <i style={{ width: width / 52, height: height / 52 }} />
              <span>{['竖幅', '方形', '横幅'][index]}</span>
              <small>
                {width} × {height}
              </small>
            </button>
          ))}
        </div>
        <div className="ni-row ni-wrap">
          <Select
            label="分辨率预设"
            options={{
              custom: '自定义',
              ...Object.fromEntries(presets.map(([w, h]) => [w + 'x' + h, w + ' × ' + h]))
            }}
            value={
              presets.some(([w, h]) => w === d.width && h === d.height) ? d.width + 'x' + d.height : 'custom'
            }
            onChange={(v: string) => {
              if (v === 'custom') return
              const [width, height] = v.split('x').map(Number)
              updateDimension({ width, height })
            }}
          />
          <div className="ni-row ni-dimensions">
            <NumberBox
              label="宽度"
              value={d.width}
              min={64}
              max={49152}
              step={64}
              onChange={(width) => updateDimension({ width })}
            />
            <IconButton
              icon={ArrowLeftRight}
              label="交换宽高"
              onClick={() => updateDimension({ width: d.height, height: d.width })}
            />
            <NumberBox
              label="高度"
              value={d.height}
              min={64}
              max={49152}
              step={64}
              onChange={(height) => updateDimension({ height })}
            />
          </div>
        </div>
        <small>宽高须为 64 的倍数，总像素上限 3,145,728。</small>
      </section>
      <section className="ni-stack ni-rule">
        <GroupTitle group="seed">种子</GroupTitle>
        <div className="ni-row">
          <NumberBox
            label="种子"
            min={0}
            max={MAX_SEED}
            value={d.seed}
            placeholder="每次随机"
            onChange={(seed) => change({ seed })}
          />
          <IconButton
            icon={Dices}
            label="随机取一个固定种子"
            onClick={() => change({ seed: crypto.getRandomValues(new Uint32Array(1))[0] })}
          />
          <button aria-pressed={d.seed === null} onClick={() => change({ seed: null })}>
            每次随机
          </button>
        </div>
        <div className="ni-between">
          <b>生成张数</b>
          <div className="ni-seg">
            {[1, 2, 3, 4].map((n) => (
              <button key={n} aria-pressed={d.samples === n} onClick={() => change({ samples: n })}>
                {n}
              </button>
            ))}
          </div>
        </div>
      </section>
      <section className="ni-stack ni-rule">
        <GroupTitle
          aside={
            <>
              <span className="ni-spacer" />
              <button
                className="ni-plain"
                onClick={() => {
                  const { steps, guidance, rescale, sampler, schedule } = emptyRecipe()
                  change({ steps, guidance, rescale, sampler, schedule })
                }}
              >
                <RotateCcw />
                重置采样
              </button>
            </>
          }
        >
          采样设置
        </GroupTitle>
        <Range
          label="步数"
          min={1}
          max={50}
          step={1}
          value={fast ? 14 : d.steps}
          disabled={fast}
          onChange={(steps) => change({ steps })}
        />
        <Range
          label="引导值"
          min={0}
          max={10}
          step={0.1}
          value={d.guidance}
          onChange={(guidance) => change({ guidance })}
        />
        {!fast && <Range label="引导重缩放" value={d.rescale} onChange={(rescale) => change({ rescale })} />}
        <div className="ni-between">
          <span>采样器</span>
          <Select
            label="采样器"
            options={samplers}
            disabled={fast}
            value={fast ? 'k_euler_ancestral' : d.sampler}
            onChange={(sampler) => change({ sampler })}
          />
        </div>
        {!isV5(d) && (
          <div className="ni-between">
            <span>噪声计划</span>
            <Select
              label="噪声计划"
              options={Object.fromEntries(schedules.map((s) => [s, s])) as Record<Recipe['schedule'], string>}
              value={d.schedule}
              onChange={(schedule) => change({ schedule })}
            />
          </div>
        )}
      </section>
    </div>
  )
}
