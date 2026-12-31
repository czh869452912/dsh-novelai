---
name: novelai-reference-sheet
description: 在 DSH 用 NovelAI V5 画角色设定页、转面三视图、多姿势或表情差分、服装拆解和道具多视角参考。适用于把同一设计的多个视图或局部安排在一张图上。
---

# 同一设计的多视图参考

用 `nai_read` 获取当前画稿、锁和目标版本的预览。续改先核对上一张的轮廓、配色、左右不对称特征与漏画的视图。保留作者在画台改过的字段。默认使用 V5、横幅 1216×832 和自定义坐标，尊重已指定的构图和锁。

## 先写一次共同设定

在主提示词开头说明参考页类型、**同一主体重复出现**、视图数量和阅读顺序。默认把完成稿作为第一项，完整的发型、脸、体型、服装分层、材质、配色与标志物写在这一个角色提示里。其他视图只写视角、裁切和动作。若某个特征没有保持一致，只把该特征补到主提示或缺失它的视图。同一件物品用相同的名称。指定浅色素底、间距、对齐线和统一比例。前后左右以角色自身为准，侧面说明朝屏幕哪侧。不要把多视角理解成多名不同人物。

用已知标签点明类型，用自然语言说明版面。将下面示例的身份、服装和版式替换为任务所需内容。不要重复质量预设。检查实际排除词，V5 的重度和人物预设会排除 `multiple views`，设定页优先用 High 与轻度排除。Medium 的排除预设固定，切换受限时先说明影响。V4.5 可关闭相冲突的预设，再按需填写排除词。不要擅自更改锁定字段。

## 把每个视图放到对应位置

设置 `useCoordinates: true`，在 `characters` 中为每个视图、动作、局部或物件单独写一项。坐标是从左上角开始的归一化中心，不能限定边框。每项 `name` 只供画台辨识，真正的观察角度、动作、裁切和渲染方式写入 `prompt`。下例为默认布局，左三栏等高线稿，中右一栏细节，最右一栏为完成稿。模板沿用参考 PNG 的 7 个中心点、顺序、画幅、23 步和 4.5 引导值。常规新画稿的引导值为 5，已有画稿只改必要字段。

```json
{
 "title":"信使多视图设定",
 "width":1216, "height":832,
 "effort":"high", "steps":23, "guidance":4.5, "undesired":"light", "useCoordinates":true,
 "prompt":"reference sheet, character sheet, multiple views, white background, cel shading. The same rain courier appears throughout. Align the three turnaround views at the feet, front, profile, then back. Stack face, clothing and boot studies in the next column. Put the fully rendered three-quarter view at the far right.",
 "characters":[
  {"name":"完成稿与角色设定","prompt":"adult rain courier, short copper bob, grey eyes, tall athletic build, navy cape with a brass clasp on her left shoulder, olive tunic, leather belt, cream boots, full body, three-quarter view, relaxed stance, fully shaded","x":0.9,"y":0.5},
  {"name":"正面","prompt":"full body, straight-on, neutral stance, flat colors","x":0.1,"y":0.5},
  {"name":"侧面","prompt":"full body, from side, facing left, flat colors","x":0.3,"y":0.5},
  {"name":"背面","prompt":"full body, from back, flat colors","x":0.5,"y":0.5},
  {"name":"头部","prompt":"expression study, upper body, slight smile, three-quarter view","x":0.7,"y":0.17},
  {"name":"服装","prompt":"torso detail, close-up of seams and fastenings, head out of frame","negative":"full body, portrait, mannequin, floating clothes","x":0.7,"y":0.5},
  {"name":"鞋履","prompt":"footwear focus, close-up, from side, walking","negative":"full body, face focus","x":0.7,"y":0.83}
 ]
}
```

按需求增删项目并改写主提示词中的布局。只有三视图时用一排三栏，中心在 1/6、1/2、5/6。表情表、动作分解、装备状态可以用网格，第 c 列第 r 行的中心为 ((c−0.5)/列数, (r−0.5)/行数)，从 1 开始计数。表情图保持镜头距离一致，动态姿势为肢体预留空间。物件写清物体、视角、结构和打开或收起等状态，可单独指定局部，避免添加人物。无单独完成稿时，第一视图或主提示负责完整设定，其余项目按视觉阅读顺序排列。V5 最多同时启用 22 项，V4.5 最多 6 项且受 5×5 网格限制。

## 出图与校对

按本轮意图调用 `nai_generate`、`nai_edit` 或 `nai_propose`。修改 `characters` 要提交完整列表。生成后实际检查视角数、左右是否镜像、配色、标志物、比例、局部串位和重叠。缺少目标图时用 `nai_look`。只报告看得到的问题。下一轮优先调整局部提示和中心，漏画时减少同屏细节或增加留白，避免整页换风格。坐标是引导，无法保证精确制图。选定成图交给下游任务用 `nai_save` 和对应图片 ID，无需重画。
