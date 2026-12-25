# ViPi Home

ViPi Home là ứng dụng Android dùng WebView để cung cấp giao diện quản lý hệ thống ViPi. Ứng dụng lưu tùy chọn cục bộ, mở phần cài đặt Wi‑Fi của Android, gửi yêu cầu HTTP đến máy chủ ViPi và dò máy chủ trong mạng LAN qua endpoint trạng thái `http://<địa-chỉ-IP>:8191/v1/status`.

## Tính năng

- Kết nối giao diện web của ViPi với các chức năng Android thông qua cầu nối JavaScript.
- Tìm máy chủ ViPi trong mạng Wi‑Fi nội bộ và hiển thị thông tin máy chủ cùng số thiết bị đang trực tuyến khi máy chủ cung cấp dữ liệu đó.
- Gửi yêu cầu GET, POST, PUT và DELETE đến dịch vụ ViPi; đồng bộ cookie giữa WebView và lớp mạng Android.
- Mở cài đặt Wi‑Fi và lưu tùy chọn ứng dụng trên thiết bị.
- Family Hub dùng máy chủ ViPi trong mạng gia đình làm điểm tập trung để theo dõi và quản lý thiết bị đã kết nối. Các mục và thao tác cụ thể phụ thuộc vào giao diện web và dịch vụ ViPi trên máy chủ.

## Cấp Wi‑Fi cho thiết bị

1. Kết nối điện thoại với mạng Wi‑Fi gia đình, hoặc mở phần cài đặt Wi‑Fi từ ứng dụng để chọn mạng.
2. Trong giao diện ViPi, bắt đầu quy trình cấp Wi‑Fi cho thiết bị cần cài đặt.
3. Chọn mạng Wi‑Fi đích và nhập mật khẩu khi được yêu cầu. Điện thoại có thể kết nối tạm thời với mạng cấu hình của thiết bị để gửi thông tin mạng.
4. Chờ thiết bị kết nối vào mạng gia đình, sau đó dùng chức năng tìm máy chủ/thiết bị để tiếp tục quản lý.

## Ghép đôi và phê duyệt

Khi thiết bị hoặc thành viên mới yêu cầu tham gia, hãy mở yêu cầu trong ViPi và kiểm tra mã ghép đôi gồm 6 chữ số. Chỉ phê duyệt khi mã hiển thị trên hai phía khớp nhau và bạn nhận ra thiết bị hoặc người đang yêu cầu. Sau khi được duyệt, thiết bị/thành viên có thể xuất hiện trong khu vực quản lý tương ứng của Family Hub.

## Build APK

Bản APK đã build sẵn được phát hành tại: https://github.com/longhd2/ViPi_Offline/releases/tag/app-v1.0.0

Để tự build từ mã nguồn, script dùng `$ANDROID_SDK` (hoặc `$ANDROID_HOME`, mặc định `$HOME/Android/Sdk`), Android platform 36 và Build Tools 36.0.0. Cần có `javac` hỗ trợ `--release 11`, `python3`, `keytool` và các công cụ Android SDK nêu trên.

Chạy từ môi trường Bash:

```bash
./build_apk.sh
```

Hoặc gọi bằng Bash từ thư mục dự án:

```bash
bash build_apk.sh
```

APK đã ký được tạo tại `dist/ViPi-App-v1.0.0.apk`. Nếu chưa có, script tạo keystore `$HOME/.android/vipi-release.keystore` với alias `vipi` và mật khẩu `vipiandroid`. Hãy giữ lại keystore này để các bản cập nhật có thể dùng cùng chữ ký.
