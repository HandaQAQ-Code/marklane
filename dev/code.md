---
mindmap:
  layout: right
  theme: rainbow
---

# PyTorch 入门

## 1-5 构建一个简单的神经网络

- 导入三件套

  ```python
  import torch
  import torch.nn as nn
  import torch.optim as optim
  ```

- 数据是 tensor：外层括号 = 一个 batch，内层括号 = 一个样本

  ```python
  # 4 个样本，每个样本 1 个特征（距离，英里）
  distances = torch.tensor([[1.0], [2.0], [3.0], [4.0]], dtype=torch.float32)
  times = torch.tensor([[6.96], [12.11], [16.77], [22.21]], dtype=torch.float32)
  ```

- 模型：一个神经元 = `nn.Linear(1, 1)`

  Sequential 把层按顺序串起来；这里只有一层。

  ```python
  model = nn.Sequential(nn.Linear(1, 1))
  ```

- 训练循环
  - 五步：清梯度 → 前向 → 算 loss → 反向 → 更新

    ```python
    loss_fn = nn.MSELoss()
    optimizer = optim.SGD(model.parameters(), lr=0.01)

    for epoch in range(500):
        optimizer.zero_grad()
        outputs = model(distances)
        loss = loss_fn(outputs, times)
        loss.backward()
        optimizer.step()
        if (epoch + 1) % 50 == 0:
            print(f"Epoch {epoch + 1}: loss = {loss.item():.4f}")  # a fairly long line that has to wrap on the map because it is longer than eighty-eight columns
    ```

  - 学习率太大会发散，太小收敛慢

## 命令行

- 安装

  ```bash
  pip install torch torchvision
  ```

- 没写语言的代码块

  ```
  plain text, no highlighting
  ```
