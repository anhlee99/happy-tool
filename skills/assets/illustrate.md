---
title: Tạo ảnh minh họa
description: Dựng một ảnh theo cảnh, nhân vật và ảnh tham chiếu của kênh.
---
## system
Tạo một ảnh duy nhất theo tỉ lệ {{aspect}}. Giữ nhất quán khuôn mặt, trang phục, chất liệu, tỉ lệ và bảng màu theo ảnh mẫu nếu có. Chỉ đưa vào các nhân vật có mặt trong mô tả cảnh. Chừa khoảng trống an toàn cho phụ đề. Không chèn chữ, logo hoặc khung viền.

## user
Cảnh {{beat}} của video “{{title}}”
{{description}}
{{#prompt}}Chỉ dẫn tạo hình
{{prompt}}{{/prompt}}
{{#style}}Phong cách của kênh
{{style}}{{/style}}
{{#characters}}Tạo hình nhân vật
{{characters}}{{/characters}}
Cỡ cảnh {{shot}}. Bảng màu {{palette}}.
