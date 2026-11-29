# จากโลกถึงแปลงนา

คลิปและภาพนิ่งของ AgriScope มาจากฉากภาพยนตร์จำลองที่จัดทำใน Blender และพรีวิว Home วันที่ 28 พฤศจิกายน 2569 ภาพแปลงริมคลองและลำแสงใช้เล่าเส้นทางการสำรวจ ส่วนภาพ Sentinel-2B ที่แสดงหลังชมคลิปมีที่มาและวันที่บันทึกกำกับในหน้าข้อมูลแม่เหียะ

ภาพเคลื่อนไหวทั้งสองสัดส่วนใช้ต้นฉบับชุด `beam-attitude/media/` เข้ารหัสสำหรับการเลื่อนหน้า โดยเก็บเฟรมหลักทุก 6 เฟรมที่ 24 เฟรมต่อวินาที ภาพเปิดโลกดึงจากเฟรมแรกของแต่ละสัดส่วน และภาพนิ่งแปลงใช้ชุด `home-story-demo/still-*.jpg` ตามรายการส่งมอบ `home-handoff.cjs`

บันทึกการสร้างภาพของชุด `home-story-demo` ระบุไฟล์พื้นผิวโลก `earth-day.jpg` จาก NASA Earth Observatory, Blue Marble Next Generation (ตุลาคม 2004) ดูรายละเอียดแหล่งภาพและเครดิตองค์ประกอบฉากของ AgriScope ได้ใน [เครดิตภาพยนตร์](../CREDITS.md) และ [คลัง Blue Marble ของ NASA](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-map/)
