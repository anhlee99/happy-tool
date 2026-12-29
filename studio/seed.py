"""Style mẫu, bổ sung theo loại và tên, giữ nguyên mọi phiên bản đã có."""

from . import store

STYLES = [
    {
        "kind": "format",
        "name": "Bài viết blog",
        "description": "Bài viết đọc trên web, 800–1200 chữ.",
        "body": (
            "Đầu ra là một bài viết blog bằng Markdown, dài 800–1200 chữ.\n"
            "- Tiêu đề dưới 70 ký tự, nêu rõ lợi ích hoặc câu hỏi chính.\n"
            "- Đoạn mở đầu tối đa 3 câu, nói ngay bài này giải quyết điều gì.\n"
            "- Chia phần bằng tiêu đề phụ (##). Mỗi đoạn 2–4 câu.\n"
            "- Kết bài tóm lại ý chính trong 2–3 câu."
        ),
    },
    {
        "kind": "format",
        "name": "Kịch bản video ngắn",
        "description": "Kịch bản lời thoại cho video 45–90 giây.",
        "body": (
            "Đầu ra là kịch bản video ngắn 45–90 giây (khoảng 130–260 chữ lời thoại).\n"
            "- Trình bày theo từng cảnh: `### Cảnh N (số giây)`, rồi dòng **Hình:** mô tả "
            "hình ảnh và dòng **Lời:** là lời đọc.\n"
            "- 3 giây đầu phải có câu móc khiến người xem dừng lại.\n"
            "- Mỗi câu lời thoại dưới 20 chữ, viết để đọc thành tiếng.\n"
            "- Cảnh cuối có lời kêu gọi hoặc câu chốt dễ nhớ."
        ),
    },
    {
        "kind": "outline",
        "name": "Nghị luận",
        "description": "Nêu vấn đề → Quan điểm → Luận điểm → Phản biện → Kết luận.",
        "body": (
            "Dàn ý đi theo đúng thứ tự:\n"
            "1. Nêu vấn đề: bối cảnh và vì sao đáng bàn.\n"
            "2. Quan điểm: nói rõ lập trường của bài trong 1–2 câu.\n"
            "3. Luận điểm và dẫn chứng: 2–4 luận điểm, mỗi luận điểm có ví dụ hoặc số liệu.\n"
            "4. Phản biện, mặt hạn chế: nêu ý kiến ngược lại mạnh nhất và trả lời nó.\n"
            "5. Kết luận: nhắc lại quan điểm và điều người đọc nên mang về."
        ),
    },
    {
        "kind": "outline",
        "name": "AIDA",
        "description": "Thu hút → Thích thú → Khao khát → Hành động.",
        "body": (
            "Dàn ý đi theo đúng thứ tự:\n"
            "1. Thu hút: một câu hỏi, con số hoặc tình huống khiến người đọc chú ý.\n"
            "2. Thích thú: giải thích vấn đề liên quan đến họ thế nào.\n"
            "3. Khao khát: cho thấy kết quả họ sẽ có, bằng ví dụ cụ thể.\n"
            "4. Hành động: một việc rõ ràng họ có thể làm ngay."
        ),
    },
    {
        "kind": "voice",
        "name": "Vui vẻ, thu hút",
        "description": "Gần gũi, nhịp nhanh, có nhấn nhá.",
        "body": (
            "Giọng văn vui vẻ, gần gũi như đang kể cho bạn bè.\n"
            "- Xưng \"mình\", gọi người đọc là \"bạn\".\n"
            "- Câu ngắn xen câu dài. Thỉnh thoảng dùng câu hỏi tu từ.\n"
            "- Dùng từ nhấn nhá và hình ảnh đời thường, tránh thuật ngữ.\n"
            "- Không dùng quá một câu cảm thán trong mỗi đoạn."
        ),
    },
    {
        "kind": "voice",
        "name": "Chuyên gia, điềm đạm",
        "description": "Rõ ràng, có căn cứ, không phóng đại.",
        "body": (
            "Giọng văn của một chuyên gia điềm đạm.\n"
            "- Xưng \"chúng tôi\" hoặc viết không xưng hô.\n"
            "- Mỗi nhận định đi kèm lý do hoặc ví dụ.\n"
            "- Không dùng từ phóng đại (\"tuyệt vời\", \"đột phá\"), không dùng câu cảm thán.\n"
            "- Giải thích thuật ngữ ngay lần đầu xuất hiện."
        ),
    },
]


def _style(kind, name, description, body):
    return dict(kind=kind, name=name, description=description, body=body)


STYLES += [
    _style("format", "Truyện kể minh họa", "Video kể chuyện 3–5 phút bằng lời dẫn và ảnh.",
           "Mỗi cảnh có Hình và Lời kể. Chọn một khoảnh khắc có thể vẽ thành ảnh, nêu nhân vật, "
           "động tác và vật làm điểm nhìn. Lời kể bổ sung điều ảnh chưa nói. Khi cần đổi ảnh, "
           "tách cảnh tại chỗ chuyển ý. Giữ đặc điểm nhận diện xuyên suốt."),
    _style("format", "Phim dọc một tập", "Kịch ngắn 9:16, mặc định 60–120 giây.",
           "Trong từng cảnh ghi địa điểm, thời điểm, hành động nhìn thấy được và từng lượt thoại "
           "theo tên nhân vật. Ưu tiên ít bối cảnh, xung đột rõ qua lựa chọn. Đặt hành động chính "
           "trong vùng giữa khung dọc, chừa chỗ cho phụ đề. Chỉ dùng lời dẫn khi cần."),
    _style("format", "Phân cảnh sản xuất", "Tách kịch bản thành cảnh và cú máy để quay.",
           "Mỗi cảnh ghi bối cảnh, ánh sáng và nhân vật hiện diện. Bên dưới đánh số cú máy 1.1, 1.2… "
           "Ghi thời lượng, cỡ hình, chuyển động máy, hành động, thoại hoặc âm thanh của từng cú. "
           "Giữ nguyên thoại nguồn khi phân rã. Cộng thời lượng cú máy cho khớp cảnh."),
    _style("format", "Video giải thích", "Thuyết minh kèm minh họa, mặc định 1–3 phút.",
           "Mỗi cảnh gồm Hình, Lời và Chữ trên màn hình nếu cần. Cho người xem thấy cơ chế bằng "
           "một thao tác, sơ đồ hoặc so sánh cụ thể. Chữ chỉ nhấn từ khóa. Phân biệt minh họa "
           "giả định với bằng chứng. Kết bằng cách tự kiểm tra điều vừa học."),
    _style("outline", "Manh mối và lời giải", "Bất thường → giả thuyết → phát hiện → giải đáp.",
           "Mở ngay bằng một chi tiết trái dự đoán. Gài hai dấu hiệu có thể nhìn lại. Để người xem "
           "thử đoán trước khi lật nghĩa một dấu hiệu. Giải đáp bằng chi tiết đã xuất hiện, "
           "khép lại bằng hình ảnh mở đầu trong cách hiểu mới."),
    _style("outline", "Xung đột và đảo chiều", "Mục tiêu → cản trở → đánh đổi → hệ quả.",
           "Cho nhân vật muốn một điều cụ thể ngay lúc này. Đối thủ có lý do riêng. Mỗi lần thử "
           "làm tăng cái giá phải trả. Đảo vị thế bằng một quyết định đã được chuẩn bị. "
           "Cho thấy hệ quả. Chỉ để ngỏ câu hỏi mới nếu đây là tập nối tiếp."),
    _style("outline", "Chuyển thể trung thành", "Giữ quan hệ nhân quả và điểm nhìn của nguyên tác.",
           "Xác định biến cố, quyết định và hậu quả bắt buộc từ tài liệu. Gộp các đoạn trùng chức năng. "
           "Chuyển nội tâm thành hành vi, khoảng lặng hoặc vật gợi nhớ. Giữ đúng người biết bí mật "
           "và lúc bí mật được tiết lộ. Không tự thêm kết cục."),
    _style("outline", "Từ ngộ nhận đến cơ chế", "Dự đoán → quan sát → giải thích → ứng dụng.",
           "Đặt câu hỏi có thể kiểm tra. Cho thấy người ta dễ đoán thế nào và điều thật sự xảy ra. "
           "Giải thích từng mắt xích qua cùng một ví dụ. Nêu một giới hạn và cách áp dụng."),
    _style("voice", "Người kể bí ẩn", "Điểm nhìn hạn chế, gợi tò mò bằng chi tiết.",
           "Chỉ kể những gì nhân vật đang nhận ra. Dùng âm thanh và vật thể cụ thể để gieo nghi vấn. "
           "Giữ câu ngắn ở lúc phát hiện. Tránh báo trước đáp án hoặc gọi tên cảm xúc thay người xem."),
    _style("voice", "Đối thoại có ẩn ý", "Phân biệt giọng nhân vật qua ý định và cách né tránh.",
           "Mỗi lượt thoại là một hành động như thăm dò, mặc cả hay che giấu. Phân biệt cách xưng hô "
           "và vốn từ từng người. Thay câu giải thích điều cả hai đã biết bằng một phản ứng có thể diễn."),
    _style("voice", "Tự sự gần gũi", "Kể ở ngôi thứ nhất bằng ký ức và chi tiết đời thường.",
           "Dẫn người nghe qua một trải nghiệm cụ thể của nhân vật. Đan câu ngắn với câu có nhịp thở. "
           "Để một chi tiết nhỏ bộc lộ thay đổi. Chỉ kể trải nghiệm có nguồn hoặc được phép hư cấu."),
    _style("visual", "Minh họa nhất quán", "Khóa diện mạo, bảng màu và đạo cụ qua các cảnh.",
           "Chọn một chất liệu minh họa và bảng màu. Gắn mỗi nhân vật với nét tóc, trang phục và "
           "vật đặc trưng. Nhắc lại dấu hiệu cần nhận ra ở mỗi hình có họ. Theo dõi tay cầm, vị trí "
           "và tình trạng đồ vật. Chỉ thay đổi khi câu chuyện giải thích."),
    _style("visual", "Cận cảnh cảm xúc", "Dẫn mắt qua ánh nhìn, cử chỉ và phản ứng.",
           "Xác lập vị trí hai bên trước khi vào cận. Giữ hướng mắt và trục đối thoại. Khi quyền chủ động "
           "đổi bên, ưu tiên nét mặt người nghe hoặc chi tiết bàn tay. Chỉ di chuyển máy có chủ đích."),
    _style("visual", "Minh họa trực quan", "Vật thật và đồ họa tối giản cho video kiến thức.",
           "Mỗi khung chỉ nhấn một quan hệ. Giữ cùng màu cho cùng đối tượng. Khi so sánh giữ góc nhìn "
           "và thang đo ổn định. Dùng nhãn ngắn dễ đọc, bỏ đồ họa trang trí gây nhiễu."),
    _style("pacing", "Mở nhanh, chốt gọn", "Cho thấy vấn đề ngay trong ba giây đầu.",
           "Mở bằng kết quả bất ngờ hoặc hành động dang dở. Cắt khi có thông tin mới, xen một nhịp "
           "chậm trước câu chốt. Dành đủ thời gian đọc chữ. Bỏ lời chào và câu chốt lặp."),
    _style("pacing", "Tăng dần căng thẳng", "Nhịp thưa → dồn dập → lặng → giải tỏa.",
           "Đầu đoạn cho đủ thời gian nhận ra chi tiết. Rút ngắn khoảng cách giữa các biến cố khi "
           "áp lực tăng. Ngắt âm hoặc giữ hình trước bước ngoặt. Nán lại để thấy hậu quả sau đó."),
    _style("pacing", "Khoảng thở tự sự", "Dựng theo câu kể và khoảng lặng.",
           "Chuyển hình ở cuối cụm ý. Để tiếng môi trường dẫn qua cảnh mới. Sau một phát hiện quan trọng "
           "giữ hình thêm một nhịp, tính khoảng lặng vào thời lượng. Tránh cắt giữa câu chỉ để đổi hình."),
]


def apply(con) -> None:
    existing = set(map(tuple, con.execute("SELECT kind, name FROM styles")))
    for item in STYLES:
        if (item["kind"], item["name"]) not in existing:
            store.save_style(con, source="seed", **item)
